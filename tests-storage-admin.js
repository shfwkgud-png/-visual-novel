'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const game=fs.readFileSync(path.join(__dirname,'novel.html'),'utf8');
const admin=fs.readFileSync(path.join(__dirname,'admin.html'),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function functions(source,names) {
  return names.map(name=>{
    const start=source.search(new RegExp('\\n(?:async )?function '+name+'\\('));
    assert(start>=0,'missing '+name);
    for(let end=source.indexOf('}',start);end>=0;end=source.indexOf('}',end+1)){
      const fn=source.slice(start,end+1);
      try { new vm.Script(fn); return fn; } catch {}
    }
    throw Error('incomplete '+name);
  }).join('\n');
}

function storageHarness() {
  const key='vn_save_hogwarts', legacy=new Map([[key,'first']]), disk=new Map(), commits=[];
  const db={transaction(_name,mode){
    let read, readKey, write, deleted;
    const tx={abort(){this.aborted=true;this.onabort();},objectStore:()=>({
      openCursor(){const request={result:null};queueMicrotask(()=>request.onsuccess());return request;},
      get(key){readKey=key;return read={};},put(value,key){write=[key,value];},delete(key){deleted=key;}
    })};
    if(mode==='readwrite') commits.push(success=>{
      if(tx.aborted)return;
      if(!success){tx.error=new Error('quota');tx.onabort();return;}
      if(read){read.result=disk.get(readKey);read.onsuccess();}
      if(write)disk.set(...write);if(deleted)disk.delete(deleted);tx.oncomplete();
    });
    return tx;
  }};
  const sb=vm.createContext({console:{log(){},warn(){}},localStorage:{
    get length(){return legacy.size;},key:i=>[...legacy.keys()][i],
    getItem:k=>legacy.get(k)??null,removeItem:k=>legacy.delete(k)
  },indexedDB:{open(){const rq={result:db};queueMicrotask(()=>rq.onsuccess());return rq;}}});
  vm.runInContext(game.slice(game.indexOf('const BULK_RE'),game.indexOf('function bulkUsage')),sb);
  return {key,legacy,disk,commits,sb};
}

test('legacy migration retains the only durable copy on abort and survives a concurrent legacy edit',async()=>{
  for(const scenario of ['success','abort','edited']){
    const {key,legacy,disk,commits,sb}=storageHarness();
    const migrating=sb.bulkInit();await tick();
    assert.equal(legacy.get(key),'first');
    if(scenario==='edited') legacy.set(key,'second');
    commits.shift()(scenario!=='abort');await migrating;
    assert.equal(legacy.get(key),{success:undefined,abort:'first',edited:'second'}[scenario]);
    assert.equal(disk.get(key),scenario==='abort'?undefined:'first');
  }
});

test('a manual slot becomes visible only after commit and an aborted overwrite preserves it',async()=>{
  const {legacy,commits,sb}=storageHarness();legacy.clear();await sb.bulkInit();
  const slot='vn_slot_hogwarts_1';
  const first=sb.storeManualSlot(slot,'old');assert.equal(sb.bulkGet(slot),null);
  commits.shift()(true);assert.equal(await first,true);
  const replacement=sb.storeManualSlot(slot,'new');assert.equal(sb.bulkGet(slot),'old');
  commits.shift()(false);assert.equal(await replacement,false);assert.equal(sb.bulkGet(slot),'old');
});

test('startup migration and manual slot overwrite preserve a newer commit from another tab',async()=>{
  const {key,sb,legacy,disk,commits}=storageHarness();
  const migrating=sb.bulkInit();await tick();disk.set(key,'other tab');commits.shift()(true);await migrating;
  assert.equal(legacy.get(key),'first');assert.equal(disk.get(key),'other tab');assert.equal(sb.bulkGet(key),'other tab');
  const saving=sb.storeManualSlot(key,'proposal');disk.set(key,'newer');commits.shift()(true);
  assert.equal(await saving,false);assert.equal(sb.bulkGet(key),'newer');assert.equal(disk.get(key),'newer');
});

test('slot deletion and cloud cleanup compare durable values, observe cancellation, and report commit failure',async()=>{
  const {key,sb,legacy,disk,commits}=storageHarness();const ready=sb.bulkInit();await tick();commits.shift()(true);await ready;
  const stale=sb.deleteBulkVersion(key,'first');disk.set(key,'other tab');commits.shift()(true);
  assert.equal(await stale,false);assert.equal(disk.get(key),'other tab');
  let authorized=true;
  const cancelled=sb.deleteBulkVersion(key,'other tab',()=>authorized);authorized=false;commits.shift()(true);
  assert.equal(await cancelled,false);assert.equal(disk.get(key),'other tab');
  const aborted=sb.deleteBulkVersion(key,'other tab');commits.shift()(false);
  assert.equal(await aborted,false);assert.equal(sb.bulkGet(key),'other tab');
  const transactions=new Set(), inFlight=sb.deleteBulkVersion(key,'other tab',()=>true,transactions);
  for(const tx of transactions)tx.abort();commits.shift()(true);
  assert.equal(await inFlight,false);assert.equal(transactions.size,0);assert.equal(disk.get(key),'other tab');
  const cleared=sb.deleteBulkVersion(key,'other tab');commits.shift()(true);
  assert.equal(await cleared,true);assert.equal(disk.has(key),false);assert.equal(sb.bulkGet(key),null);
  assert.equal(legacy.has(key),false);
});

test('a conflicting play save keeps the custom episode and other concurrent edits',async()=>{
  let stories={game:{title:'original'}},alerts=0;
  const sb=vm.createContext({saveKeyFor:id=>id,bulkGet:()=>'observed save',confirm:()=>true,
    getLocalStories:()=>structuredClone(stories),localStorage:{setItem:(_k,v)=>{stories=JSON.parse(v);}},
    deleteBulkVersion:async()=>{stories.other={title:'new'};return false;},
    renderMy(){},renderHome(){},showStatToast(){alerts++;}});
  vm.runInContext(functions(game,['deleteLocalStory']),sb);await sb.deleteLocalStory('game');
  assert.deepEqual(stories,{game:{title:'original'},other:{title:'new'}});assert.equal(alerts,1);
});

test('private illustration requests authenticate via headers and stale fetches cannot reopen a closed scene',async()=>{
  const requests=[], revoked=[], notices=[], element={style:{},classList:{toggle(){},add(){},remove(){}},
    removeAttribute(){delete this.src;},getAttribute(){return this.src;}};
  const sb=vm.createContext({STORY:{id:'test'},SYNC_URL:'https://fixture.invalid',authToken:()=>'fixture-account',
    cgPickVariant:k=>k,document:{getElementById:()=>element,body:{classList:{add(){},remove(){}}}},
    AbortController,encodeURIComponent,URL:{createObjectURL:()=>'blob:fixture',revokeObjectURL:url=>revoked.push(url)},
    showStatToast:m=>notices.push(m),fetch:(url,init)=>new Promise((resolve,reject)=>requests.push({url,init,resolve,reject}))});
  vm.runInContext('let currentCG=null,cgRequest=null,cgObjectUrl=null,cgAuthNoticeShown=false;\n'+functions(game,['cgUrlFor','showEventCG','hideEventCG']),sb);
  const show=sb.showEventCG('fixture');
  assert.equal(requests[0].init.headers['X-Auth'],'fixture-account');
  assert.doesNotMatch(requests[0].url,/fixture-account/);
  requests[0].resolve(new Response('image'));await show;
  assert.equal(element.src,'blob:fixture');sb.hideEventCG();assert.deepEqual(revoked,['blob:fixture']);
  const stale=sb.showEventCG('other');sb.hideEventCG();assert.equal(requests[1].init.signal.aborted,true);
  requests[1].resolve(new Response('other'));await stale;assert.equal(element.src,undefined);
  const old=sb.showEventCG('old'), next=sb.showEventCG('next');
  assert.equal(requests[2].init.signal.aborted,true);requests[2].resolve(new Response(null,{status:401}));await old;
  requests[3].reject(new Error('offline'));await next;assert.equal(element.src,undefined);assert.equal(notices.length,0);
  for(const status of [401,403]) {
    const pending=sb.showEventCG('same');requests.at(-1).resolve(new Response(null,{status}));await pending;
  }
  assert.equal(notices.length,1);assert.match(notices[0],/로그인/);assert.match(notices[0],/서버/);
});

test('Continue on a future save and a failed slot restore do not start or save a replacement story',()=>{
  const raw=JSON.stringify({dataVersion:99,gameHistory:[{}],turnCount:20});
  let starts=0,writes=0,homes=0;
  const sb=vm.createContext({window:{},PROVIDER:'nim',NIM_URL:'fixture',SAVE_DATA_VERSION:5,
    document:{getElementById:()=>({style:{},value:'fixture'})}, setupInputHandlers(){},
    STORY:{id:'hogwarts'},saveKeyFor:id=>id,bulkGet:()=>raw,showStatToast(){},renderHome(){homes++;},
    beginStory(){starts++;},slotKey:n=>String(n),confirm:()=>true,toggleSlots(){},resetSprites(){},
    resetTurnAsyncWork(){},restoreAndReplayInner(){throw Error('unreadable slot');},exitToMain(){homes++;},
    autoSave(){writes++;},console:{error(){}}});
  vm.runInContext(functions(game,['startGame','loadSave','migrateSave','loadFromSlot','restoreAndReplay']),sb);
  sb.startGame(true);assert.equal(homes,1);assert.equal(starts,0);
  sb.bulkGet=()=>JSON.stringify({dataVersion:5}); sb.loadFromSlot(1);
  assert.equal(homes,2);assert.equal(writes,0);
});

test('admin editor writes the viewed revision and reports a conflict without claiming deletion',async()=>{
  let revision='"one"', body='{"turn":1}', notifications=[];
  const elements={viewerTa:{},viewerKey:{},viewer:{style:{}}}, writes=[];
  const sb=vm.createContext({API:'https://fixture.invalid',hdr:()=>({'X-Auth':'fixture'}),
    toast:s=>notifications.push(s),confirm:()=>true,loadKeys(){},document:{getElementById:id=>elements[id]},
    fetch:async(_url,init)=>{
      if(!init.method) return new Response(body,{headers:{ETag:revision}});
      writes.push(init.headers['If-Match']);
      if(init.headers['If-Match']!==revision) return new Response(null,{status:412});
      body=init.body;revision='"two"';return new Response(null,{headers:{ETag:revision}});
    }});
  vm.runInContext('let curKey=null,viewedRecord=null;\n'+functions(admin,
    ['readAdminKey','writeAdminKey','viewKey','saveViewer','delKey']),sb);
  await sb.viewKey('save:hogwarts');elements.viewerTa.value='{"turn":2}';await sb.saveViewer();
  assert.equal(body,'{"turn":2}');revision='"newer"';notifications=[];
  await sb.delKey('save:hogwarts');assert.deepEqual(writes,['"one"','"two"']);
  assert.match(notifications[0],/버전이 달라/);assert.equal(body,'{"turn":2}');
});

test('character-sheet backup preserves other cloud names and a declined reload preserves local edits',async()=>{
  let cloud={another:{name:'another'}}, local='{}', notice;
  const sb=vm.createContext({API:'https://fixture.invalid',hdr:()=>({'X-Auth':'fixture'}),Response,
    toast:s=>notice=s,confirm:()=>false,refreshSavedList(){},savedChars:()=>JSON.parse(local),
    collectSheet:()=>({name:'Alice'}),localStorage:{getItem:()=>local,setItem:(_k,v)=>{local=v;}},
    fetch:async(_url,init)=>{
      if(!init.method) return new Response(JSON.stringify(cloud),{headers:{ETag:'"one"'}});
      assert.equal(init.headers['If-Match'],'"one"');cloud=JSON.parse(init.body);
      return new Response(null,{headers:{ETag:'"two"'}});
    }});
  vm.runInContext(functions(admin,['readAdminKey','writeAdminKey','saveSheet','loadSheet']),sb);
  await sb.saveSheet();assert.deepEqual(Object.keys(cloud).sort(),['Alice','another']);
  assert.match(notice,/클라우드에 저장/);cloud={older:{}};await sb.loadSheet();
  assert.deepEqual(JSON.parse(local),{Alice:{name:'Alice'}});
});

test('admin image deletion reports the API result, and upload copies the returned gallery URL',async()=>{
  const notices=[];let copied,reloads=0,status=503;
  const sb=vm.createContext({API:'https://fixture.invalid',hdr:()=>({}),confirm:()=>true,toast:s=>notices.push(s),
    loadImgs:()=>reloads++,genImages:{c:[{b64:'fixture'}]},normalizeAlphaBlob:async()=>new Blob(['image']),
    navigator:{clipboard:{writeText:async url=>{copied=url;}}},
    fetch:async(_url,init)=>init.method==='DELETE'?new Response(null,{status}):Response.json({url:'https://fixture.invalid/img/ns/fixture.png'})});
  vm.runInContext(functions(admin,['delImg','uploadGen']),sb);
  await sb.delImg('image');assert.match(notices.at(-1),/실패.*503/);assert.equal(reloads,0);
  status=200;await sb.delImg('image');assert.equal(notices.at(-1),'삭제됨');assert.equal(reloads,1);
  await sb.uploadGen('c',0);assert.equal(copied,'https://fixture.invalid/img/ns/fixture.png');
});

function usagePanel({payload, status=200, networkError=false, key='fixture', budget, local={}, remote=null}) {
  const table={}, server={}, requests=[];
  const stored={vn_tokens:JSON.stringify(local),vn_cfg:JSON.stringify({orKey:key}),vn_budget:budget};
  const sb=vm.createContext({_tokRemote:remote,localStorage:{getItem:k=>stored[k]??null},
    document:{getElementById:id=>id==='tokTable'?table:server},fetch:async(url,init)=>{
      requests.push({url,init});
      if(networkError)throw Error('offline');
      return new Response(JSON.stringify(payload),{status});
    }});
  vm.runInContext(functions(admin,['tokInit','tokMerge']),sb);
  return sb.tokInit().then(()=>({html:table.innerHTML,text:server.textContent,requests}));
}

test('key usage distinguishes OpenRouter credits, BYOK and a manual budget even before local play',async()=>{
  const r=await usagePanel({payload:{data:{usage:7.52,byok_usage:19.25}},budget:'25'});
  assert.match(r.text,/크레딧 사용액 \$7\.5200/);
  assert.match(r.text,/BYOK 외부 추론 비용 \$19\.2500/);
  assert.match(r.text,/수동 BYOK 예산 잔여 추정 \$5\.75/);
  assert.match(r.html,/Google Cloud 크레딧 잔액/);
  assert.match(r.html,/스토리 사용 기록이 없습니다/);
  assert.equal(r.requests.length,1);
  assert.equal(r.requests[0].init.headers.Authorization,'Bearer fixture');
  const unbudgeted=await usagePanel({payload:{data:{usage:0,byok_usage:0}}});
  assert.match(unbudgeted.text,/크레딧 사용액 \$0\.0000/);
  assert.match(unbudgeted.text,/BYOK 외부 추론 비용 \$0\.0000/);
  assert.doesNotMatch(unbudgeted.text,/예산/);
});

test('missing, malformed and failed key usage are never presented as zero spend',async()=>{
  for(const args of [{payload:{data:{}}},{payload:{data:{usage:null,byok_usage:-1}}},
    {payload:{data:{usage:'',byok_usage:false}}},{payload:{error:'denied'},status:403},
    {networkError:true},{payload:undefined}]) {
    const r=await usagePanel({...args,budget:'20'});
    assert.match(r.text,/확인 불가|조회 실패/);
    assert.doesNotMatch(r.text,/\$|예산 잔여/);
  }
  const partial=await usagePanel({payload:{data:{usage:0.07}}});
  assert.match(partial.text,/\$0\.0700.*BYOK 외부 추론 비용 확인 불가/);
  const noKey=await usagePanel({key:''});
  assert.equal(noKey.requests.length,0);assert.match(noKey.text,/키를 저장/);
});

test('story usage labels merged records accurately and renders story titles as plain text',async()=>{
  const local={fixture:{title:'<마법> & 편지',in:10,out:4,turns:1,cost:0.1}};
  const remote={fixture:{title:'기존',in:30,out:7,turns:3,cost:1.9}};
  const r=await usagePanel({payload:{data:{usage:1,byok_usage:5}},budget:'4',local,remote});
  assert.match(r.html,/&lt;마법&gt; &amp; 편지/);assert.doesNotMatch(r.html,/<마법>/);
  assert.match(r.html,/스토리 기록에 보고된 비용 <b>\$1\.9000/);
  assert.match(r.html,/클라우드 기록 반영됨/);assert.doesNotMatch(r.html,/이 기기 사용/);
  assert.match(r.text,/수동 BYOK 예산 초과 추정 \$1\.00/);
  assert.match(r.text,/턴당 평균 비용으로 환산하면 약 0턴/);
  const available=await usagePanel({payload:{data:{usage:1,byok_usage:5}},budget:'7',local,remote});
  assert.match(available.text,/턴당 평균 비용으로 환산하면 약 3턴/);
});
