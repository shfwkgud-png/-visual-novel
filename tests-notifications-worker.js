'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { Readable } = require('node:stream');
const { createServer } = require('node:http');
const { createGzip, createGunzip } = require('node:zlib');
let worker, PandoraSyncStore, successfulScene, fixtureKey;
const gid = 'aad952b6-4624-4f53-be3a-c64558b0b828';
const endpoint = 'https://web.push.apple.com/Qfixture';
const savedFetch = global.fetch, realNow = Date.now;
const sse = items => items.map(item => 'data: ' + JSON.stringify(item) + '\r\n\r\n').join('') + 'data: [DONE]\r\n\r\n';
const event = (content, finish_reason) => ({choices:[{delta:{content},finish_reason}]});
const scene = JSON.stringify({narration:'연회장 문이 열린다.',dialogue:[]});
const complete = sse([event(scene,'stop')]);
before(async () => {
  ({ default:worker, PandoraSyncStore } = await import('./worker/sync.js'));
  ({ successfulScene } = await import('./worker/gen-notify.js'));
  const key = await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  fixtureKey = JSON.stringify(await crypto.subtle.exportKey('jwk',key.privateKey));
});
after(() => { global.fetch=savedFetch; Date.now=realNow; });

test('relay forwards only the 429 retry delay and never reissues a generation',async()=>{
  const h=harness();
  for(const status of [429,403]){
    let calls=0;
    global.fetch=async()=>{calls++; return new Response('{"error":{"message":"Resource exhausted. Please try again later."}}',
      {status,headers:{'Retry-After':'7','X-Unrelated':'private'}});};
    const r=await h.call('/gen?id='+gid,{method:'POST',headers:{'X-OR-Key':'fixture'},body:'{}'});
    assert.equal(r.status,status);
    assert.equal(calls,1);
    assert.equal(r.headers.get('X-Unrelated'),null);
    assert.equal(r.headers.get('Retry-After'),status===429?'7':null);
    if(status===429)assert.match(r.headers.get('Access-Control-Expose-Headers'),/\bRetry-After\b/i);
    assert.match(await r.text(),/Resource exhausted/);
    assert.equal(h.parked.length,0);
  }
});

function harness(transcript=complete, pushStatuses=[], compressibleOrigin=false) {
  const map = new Map(), pushes=[], parked=[], metadata=new Map(), names=[], waits=[];
  let chain=Promise.resolve(), alarm, failStore=false, upstreamStream, upstreamHeaders;
  const write = chunk => upstreamStream.enqueue(typeof chunk==='string' ? new TextEncoder().encode(chunk) : chunk);
  const ctx = {
    blockConcurrencyWhile(fn) { const next=chain.then(fn); chain=next.catch(()=>{}); return next; },
    storage:{
      get:async k=>structuredClone(map.get(k)),
      put:async (k,v)=>{ if (failStore) throw Error('fixture storage offline'); map.set(k,structuredClone(v)); },
      delete:async k=>map.delete(k), setAlarm:async t=>{alarm=t;},
      sql:{exec(){throw Error('notification touched save tables');}}
    }
  };
  const env={
    PANDORA_KV:{
      put:async(k,v,options)=>{parked.push({k,v});metadata.set(k,options.metadata);},
      get:async k=>parked.find(record=>record.k===k)?.v ?? null,
      getWithMetadata:async(k,type)=>{
        assert.equal(type,'stream');
        const row=parked.find(record=>record.k===k);
        return {value:row ? new Response(row.v).body : null,metadata:metadata.get(k) ?? null};
      }
    }, VAPID_PRIVATE_JWK:fixtureKey, VAPID_PUBLIC:'fixture-public'
  };
  const obj = new PandoraSyncStore(ctx,env);
  env.PANDORA_SYNC_STORE={idFromName:n=>{names.push(n);return n;},get:()=>obj};
  global.fetch=async (url,init)=>{
    if (String(url)==='https://openrouter.ai/api/v1/chat/completions') {
      upstreamHeaders = new Headers(init.headers);
      const body=new ReadableStream({start(controller){upstreamStream=controller;}});
      if(compressibleOrigin && upstreamHeaders.get('Accept-Encoding')!=='identity') {
        // Worker fetch normally negotiates compression. This origin finishes its gzip block at EOF.
        return new Response(Readable.toWeb(Readable.fromWeb(body).pipe(createGzip()).pipe(createGunzip())));
      }
      return new Response(body);
    }
    assert.equal(String(url),endpoint); pushes.push(init); return new Response(null,{status:pushStatuses.shift() || 201});
  };
  const call=(path,init)=>worker.fetch(new Request('https://fixture.invalid'+path,init),env,{waitUntil:p=>waits.push(p)});
  return {
    pushes, parked, metadata, names, map, obj, env, alarm:()=>alarm, offline:()=>{failStore=true;},
    async start(extra={}, dest=endpoint) {
      const response=await call('/gen?id='+gid,{method:'POST',headers:{'X-OR-Key':'fixture',
        'X-Push-Mode':'visibility-v1','X-Push-Hidden':'0','X-Push-Sub':btoa(JSON.stringify({endpoint:dest})),...extra},body:'{}'});
      assert.equal(response.status,200); return response;
    },
    write, upstreamHeaders:()=>upstreamHeaders, settled:()=>Promise.all(waits),
    fail:err=>upstreamStream.error(err),
    async finish() { write(transcript); upstreamStream.close(); await Promise.all(waits); },
    visible:(v,id=gid)=>call('/gen/visibility?id='+id,{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},
      body:typeof v==='string'?v:JSON.stringify(v)}),
    call,
  };
}

test('relay delivers the first SSE event before upstream close and parks the complete transcript afterward',{timeout:3000},async()=>{
  const first='data: '+JSON.stringify(event('첫 조각',null))+'\r\n\r\n';
  const tail=sse([event('마지막 조각','stop')]);
  const h=harness(tail), response=await h.start();
  assert.equal(h.upstreamHeaders().get('Accept'),'text/event-stream');
  assert.equal(response.headers.get('Cache-Control'),'no-store, no-transform');
  assert.match(response.headers.get('Server-Timing'),/^pandora_upstream_headers;dur=\d+$/);
  assert(response.headers.get('Access-Control-Expose-Headers').split(',').includes('Server-Timing'));
  const reader=response.body.getReader();
  h.write(first);
  const chunk=await reader.read();
  assert.equal(chunk.done,false);
  assert.equal(new TextDecoder().decode(chunk.value),first);
  assert.equal(h.parked.length,0);
  await h.finish();
  assert.equal(new TextDecoder().decode((await reader.read()).value),tail);
  assert.equal((await reader.read()).done,true);
  assert.deepEqual(h.parked,[{k:'gen:'+gid,v:first+tail}]);
});
test('a compression-capable origin delivers its first text on the open connection and parks the rest after disconnect',{timeout:3000},async()=>{
  const first='data: '+JSON.stringify(event('첫 문장',null))+'\n\n';
  const tail=sse([event('다음 문장','stop')]);
  const h=harness(tail,[],true), response=await h.start();
  const reader=response.body.getReader();
  h.write(first);
  // The origin is deliberately kept open until its first real text reaches the caller.
  let timer;
  try {
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('first text still buffered at the origin')),1500);});
    const firstRead=await Promise.race([reader.read(),deadline]);
    assert.equal(new TextDecoder().decode(firstRead.value),first);
  } finally {clearTimeout(timer);}
  const cancelled=reader.cancel();
  await h.finish();
  await cancelled;
  assert.deepEqual(h.parked,[{k:'gen:'+gid,v:first+tail}]);
});
test('native HTTP response sends early text and continues the same request after client cancellation',{timeout:5000},async(t)=>{
  const first='data: '+JSON.stringify(event('첫 문장',null))+'\n\n';
  const tail=sse([event('마지막 문장','stop')]);
  let originResponse, calls=0;
  const origin=createServer((req,res)=>{
    calls++;
    originResponse=res;
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.write(first);
  });
  await new Promise((resolve,reject)=>{origin.once('error',reject);origin.listen(0,'127.0.0.1',resolve);});
  t.after(()=>{origin.closeAllConnections();return new Promise(resolve=>origin.close(resolve));});
  const h=harness();
  global.fetch=(url,init)=>{
    assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');
    return savedFetch('http://127.0.0.1:'+origin.address().port,init);
  };
  const response=await h.start({'X-Push-Mode':'legacy'}), reader=response.body.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value),first);
  await reader.cancel();
  assert.equal(h.parked.length,0);
  originResponse.end(tail);
  await h.settled();
  assert.equal(calls,1);
  assert.deepEqual(h.parked,[{k:'gen:'+gid,v:first+tail}]);
});
test('upstream read failure reaches the client and cannot park a partial response or notify',async()=>{
  const h=harness();
  const reader=(await h.start({'X-Push-Hidden':'1'})).body.getReader();
  h.write('data: ');
  assert.equal(new TextDecoder().decode((await reader.read()).value),'data: ');
  h.fail(Error('origin disconnected'));
  const failure=new TextDecoder().decode((await reader.read()).value);
  assert.match(failure,/RELAY_STREAM_FAILED/);
  assert.ok((await reader.read()).done);
  await h.settled();
  const archive=await (await h.call('/gen?id='+gid)).text();
  assert.equal(archive,failure.trimStart());
  assert.doesNotMatch(archive,/origin disconnected/);
  assert.equal(h.pushes.length,0);
});
test('a clean EOF after only keep-alives reports a terminal failure',async()=>{
  const h=harness(': OPENROUTER PROCESSING\n\n'.repeat(38));
  const response=await h.start();
  await h.finish();
  assert.match(await response.text(),/RELAY_STREAM_FAILED/);
  assert.match(await (await h.call('/gen?id='+gid)).text(),/RELAY_STREAM_FAILED/);
  assert.equal(h.pushes.length,0);
});
test('client receives EOF while the recovery write is still pending',{timeout:3000},async()=>{
  const h=harness();
  let allowWrite;
  const ready=new Promise(resolve=>{allowWrite=resolve;});
  const store=h.env.PANDORA_KV.put;
  h.env.PANDORA_KV.put=async(...args)=>{await ready;await store(...args);};
  const response=await h.start(), finishing=h.finish();
  try {
    assert.equal(await response.text(),complete);
    assert.equal(h.parked.length,0);
  } finally {allowWrite();}
  await finishing;
  assert.equal(h.parked.length,1);
});
test('visible throughout, or foreground return before completion, produces no push',async()=>{
  for (const transitions of [[],[{seq:2,hidden:false},{seq:1,hidden:true}]]) {
    const h=harness(); await h.start();
    for (const v of transitions) assert.equal((await h.visible(v)).status,204);
    await h.finish(); assert.equal(h.pushes.length,0); assert.equal(h.parked.length,1);
  }
});

test('timing measures first upstream data and completed text event even after disconnect; diagnostics expose only timings',async()=>{
  let now=10000;
  Date.now=()=>now;
  const h=harness('data: [DONE]\r\n\r\n'), path='/gen?id='+gid;
  const first=': heartbeat\r\n\r\ndata: {"choices":[{"delta":{"role":"assistant","reasoning":"private"}}]}\r\n\r\n';
  const item='data: {"choices":[\r\ndata: {"delta":{"content":[{"type":"text","text":"첫 글자"}]}}]}\r\n\r\n';
  const bytes=new TextEncoder().encode(item);
  const nextTick=()=>new Promise(resolve=>setImmediate(resolve));
  try {
    const response=await h.start();
    const early=await h.call(path+'&timing=1');
    assert.equal(early.status,404);
    assert.equal(early.headers.get('Cache-Control'),'no-store');
    const cancelled=response.body.cancel();
    now+=75; h.write(first); await nextTick();
    const split=bytes.indexOf(0xec)+1;
    assert.ok(split>0);
    now+=100; h.write(bytes.slice(0,split)); await nextTick();
    now+=90; h.write(bytes.slice(split)); await nextTick();
    now+=310; await h.finish(); await cancelled;
    const key='gen:'+gid;
    assert.deepEqual(h.metadata.get(key),{firstByteMs:75,firstTextMs:265,endMs:575});
    h.metadata.set(key,{...h.metadata.get(key),irrelevant:'private metadata'});
    const timing=await h.call(path+'&timing=1');
    assert.equal(timing.headers.get('Cache-Control'),'no-store');
    assert.deepEqual(await timing.json(),{firstByteMs:75,firstTextMs:265,endMs:575});
    assert.equal(await (await h.call(path)).text(),first+item+'data: [DONE]\r\n\r\n');
    h.metadata.delete(key);
    assert.equal((await h.call(path+'&timing=1')).status,404);
  } finally {Date.now=realNow;}
});
test('empty and reasoning-only streams cannot produce a first-text measurement',async()=>{
  for (const data of ['',sse([event([{text:'private',thought:true}],null)]),': pending\n\ndata: {"choices":[{"delta":{"content":"","reasoning":"private"}}]}\n\ndata: [DONE]\n\n']) {
    const h=harness(data);await h.start();await h.finish();
    const timing=await (await h.call('/gen?id='+gid+'&timing=1')).json();
    assert.equal(timing.firstTextMs,null);
    assert.equal(timing.firstByteMs===null,!data);
    assert.ok(Number.isFinite(timing.endMs));
  }
});
test('visibility arriving before start overrides initial state and repeated events send once',async()=>{
  const h=harness(); await h.visible({seq:1,hidden:true}); await h.start(); await h.finish();
  await Promise.all([h.visible({seq:2,hidden:true}),h.visible({seq:3,hidden:true})]);
  assert.equal(h.pushes.length,1); assert.equal(h.pushes[0].redirect,'error');
  assert.ok(h.names.every(n=>n==='gen-notify:'+gid));
});
test('late hidden can claim completed response, but disabled is terminal',async()=>{
  for (const disabled of [true,false]) {
    const h=harness(); await h.start(); await h.finish();
    if(disabled)await h.visible({seq:3,hidden:false,disabled:true});
    await Promise.all([h.visible({seq:1,hidden:true}),h.visible({seq:2,hidden:true})]);
    assert.equal(h.pushes.length,disabled?0:1);
  }
});
test('transient push errors retry while hidden; returning to the foreground suppresses retries',async()=>{
  let now=realNow(); Date.now=()=>now;
  try {
    for (const hidden of [true,false]) {
      const h=harness(complete,[503,201]); await h.start({'X-Push-Hidden':'1'}); await h.finish();
      assert.equal(h.pushes.length,1); assert.equal(h.alarm(),now+5000);
      if(!hidden) await h.visible({seq:1,hidden:false});
      now+=5001; await h.obj.alarm(); await h.obj.alarm();
      assert.equal(h.pushes.length,hidden?2:1);
    }
    const gone=harness(complete,[410]); await gone.start({'X-Push-Hidden':'1'}); await gone.finish();
    await gone.obj.alarm(); assert.equal(gone.pushes.length,1);
  } finally { Date.now=realNow; }
});
test('a hidden start can notify, legacy clients and unsupported push targets never can',async()=>{
  for (const [headers,dest,count] of [
    [{'X-Push-Hidden':'1'},endpoint,1],
    [{'X-Push-Hidden':'1','X-Push-Mode':'legacy'},endpoint,0],
    [{'X-Push-Hidden':'1'},'https://example.invalid/not-push',0]
  ]) {
    const h=harness(); await h.start(headers,dest); await h.finish();
    assert.equal(h.pushes.length,count); assert.equal(h.names.length,count?2:0);
  }
});
test('only a completed scene can send, including escaped and chunked dialogue',async()=>{
  const failures=[sse([event('', 'stop')]),sse([event(scene,'length')]),sse([event(scene,'content_filter')]),
    sse([event(scene,null)]),sse([event(scene,'stop'),{error:{code:503}}]),sse([event('{"narration":"unfinished"','stop')]),
    sse([event('Sorry, I cannot help.', 'stop')]),sse([event(JSON.stringify({narration:'죄송하지만 생성할 수 없습니다.'}),'stop')]),
    sse([{choices:[{delta:{content:scene,refusal:'declined'},finish_reason:'stop'}]}])];
  for(const body of failures) {
    const h=harness(body); await h.start({'X-Push-Hidden':'1'}); await h.finish(); assert.equal(h.pushes.length,0);
  }
  const lines=JSON.stringify({dialogue:[{text:'어디로 가?'}]});
  assert.equal(successfulScene(sse([event(lines.slice(0,7),null),event([{type:'text',text:lines.slice(7)}],'stop')])),true);
});
test('expiry prevents late sends and alarm removes only notification state',async()=>{
  const h=harness(); let now=realNow(); Date.now=()=>now;
  try {
    h.map.set('other','keep'); await h.start(); await h.finish();
    assert.equal(h.alarm(),now+900_000);
    now+=900_001; await h.visible({seq:1,hidden:true}); assert.equal(h.pushes.length,0);
    await h.obj.alarm(); assert.deepEqual([...h.map],[['other','keep']]);
    await h.visible({seq:2,hidden:true}); assert.equal(h.pushes.length,0);
  } finally { Date.now=realNow; }
});
test('lifecycle rejects invalid capabilities, untrusted input and excessive bodies without opening storage',async()=>{
  const h=harness();
  assert.equal((await h.visible({seq:1,hidden:true},'short-id')).status,400);
  for(const body of ['bad',{seq:0,hidden:true},{seq:1,hidden:'true'},{seq:1,hidden:true,endpoint}])
    assert.equal((await h.visible(body)).status,400);
  assert.equal((await h.visible('a'.repeat(300))).status,413);
  assert.equal((await h.call('/gen/visibility?id='+gid,{method:'GET'})).status,405);
  assert.equal(h.names.length,0);
  const cors=await h.call('/gen?id='+gid,{method:'OPTIONS'});
  assert.match(cors.headers.get('Access-Control-Allow-Headers'),/X-Push-Mode,X-Push-Hidden/);
});
test('storage failures cannot turn a successful generation into a foreground notification',async()=>{
  const h=harness(); h.offline(); await h.start({'X-Push-Hidden':'1'}); await h.finish();
  assert.equal(h.pushes.length,0); assert.equal(h.parked.length,1); assert.equal((await h.visible({seq:1,hidden:true})).status,503);
});
