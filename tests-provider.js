'use strict';
// Real provider serializers/parsers with deterministic network fixtures. No API keys or model calls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, 'novel.html'), 'utf8');
function grab(name) {
  let start = source.indexOf('\nfunction ' + name + '(');
  if (start < 0) start = source.indexOf('\nasync function ' + name + '(');
  assert(start >= 0, name + ' missing');
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
const helpers = ['isFreeApiMode', 'isFreeOpenRouterModel', 'safeProviderErrorText', 'providerErrorDetails', 'vertexCapacityDelay', 'providerRequestError', 'llmRequestCurrent',
  'providerDeadline', 'permanentProviderError', 'providerFailureText', 'llmRequestProfile', 'callLlmTask', 'createSseParser', 'beginProviderAttempt', 'readProviderStream', 'providerText',
  'readMainRelayStream', 'fetchGemini', 'fetchNim', 'parseSseTranscript', 'llmSmall'];
const cases = [];
const test = (name, run) => cases.push({ name, run });
const sse = (events, tail = true) => events.map(j => 'data: ' + JSON.stringify(j)).join('\r\n\r\n') + (tail ? '\r\n\r\ndata: [DONE]\r\n\r\n' : '');
function stream(text, chunkSize = 7) {
  const bytes = new TextEncoder().encode(text); let index = 0;
  return { ok: true, status: 200, body: { getReader: () => ({
    read: async () => index >= bytes.length ? { done: true } : { done: false, value: bytes.slice(index, index += chunkSize) },
    releaseLock() {}
  }) } };
}
const answer = (text = '{"state_update":{}}', finish = 'stop') => stream(sse([
  { choices: [{ delta: { content: text }, finish_reason: finish }] },
  { usage: { prompt_tokens: 30, completion_tokens: 20 } }
]));
function harness(overrides = {}) {
  const calls = [], tokens = [], timers = new Map(), toasts = [];
  let timerId = 0;
  const sb = {
    PROVIDER: 'openrouter', FREE_TEST_MODE: false, GEMINI_MODEL: 'gemini-3.5-flash',
    OPENROUTER_KEY: 'fixture-only', API_KEY: 'fixture-only', OPENROUTER_URL: 'https://fixture.invalid/openrouter',
    NIM_URL: 'https://fixture.invalid/nim', NIM_MODEL: 'qwen/test', SLOW_FALLBACK_MODEL: 'google/gemini-2.5-pro',
    curORModel: () => 'google/gemini-3.5-flash', AbortController, TextDecoder, Date, console,
    setTimeout: (fn, ms) => { const id = ++timerId; timers.set(id, { fn, ms }); return id; },
    clearTimeout: id => timers.delete(id),
    recTokens: (...args) => tokens.push(args), showStatToast: text => toasts.push(text),
    fetch: async () => answer(), ...overrides
  };
  const fixtureFetch = sb.fetch;
  sb.fetch = async (url, options) => {
    calls.push({ url, method:options.method || 'GET', headers: options.headers, body: options.body ? JSON.parse(options.body) : null, signal: options.signal });
    return await fixtureFetch(url, options);
  };
  sb.window = sb;
  vm.createContext(sb); vm.runInContext(helpers.map(grab).join('\n'), sb);
  return { sb, calls, tokens, timers, toasts };
}

test('utility output limits no longer inherit the main 16k allowance', () => {
  const h = harness();
  assert.equal(h.sb.llmRequestProfile('openrouter', 'google/gemini-3.5-flash', 4000, 'main').maxTokens, 16000);
  assert.equal(h.sb.llmRequestProfile('openrouter', 'google/gemini-3.5-flash', 2500, 'state').maxTokens, 3524);
  assert.equal(h.sb.llmRequestProfile('openrouter', 'google/gemini-3.5-flash', 300, 'choices').maxTokens, 1324);
  assert.equal(h.sb.llmRequestProfile('openrouter', 'openrouter/free', 128, 'probe').maxTokens, 128);
});
test('Gemini and OpenRouter distinguish headers, first transport bytes and first usable text', async () => {
  for (const provider of ['gemini', 'openrouter']) {
    let clock=1000;
    const trace={clickedAt:900, attempts:0};
    const delta=provider==='gemini' ? {candidates:[{content:{parts:[{text:'scene'}]}}]}
      : {choices:[{delta:{content:'scene'}}]};
    const chunks=[': keepalive\n\n',sse([delta])].map(s=>new TextEncoder().encode(s));
    let offset=0;
    const h=harness({PROVIDER:provider, Date:{now:()=>clock}, SYNC_URL:'https://fixture.invalid/relay',
      crypto:{randomUUID:()=>'test-id'}, fetch:async()=>{
        clock+=25;
        return {ok:true,status:200,headers:new Headers({'Server-Timing':'edge;dur=2, pandora_upstream_headers;dur=14'}),body:{getReader:()=>({
          read:async()=>{clock+=100; return offset<chunks.length?{value:chunks[offset++],done:false}:{done:true};},
          releaseLock(){}
        })}};
      }});
    const result=await h.sb.callLlmTask('sys',[],{task:'main',json:true,onChunk(){},latency:trace});
    assert.equal(result.text,provider === 'gemini' ? '{"narration":"scene' : 'scene');
    assert.equal(trace.route,provider==='gemini'?'gemini-direct':'openrouter-relay');
    assert.equal(trace.clickToRequestMs,100);
    assert.equal(trace.requestToHeadersMs,25);
    assert.equal(trace.relayToUpstreamHeadersMs,provider==='openrouter'?14:null);
    assert.equal(trace.requestToFirstChunkMs,125);
    assert.equal(trace.requestToFirstTextMs,225);
    assert.equal(trace.chunkCount,2);
    assert.equal(trace.bytes,chunks[0].length+chunks[1].length);
    assert.equal(trace.maxChunkBytes,chunks[1].length);
  }
});
test('a stalled live scene picks up only its own completed archive before the main timeout', async () => {
  const scene = '{"narration":"창문이 열린다.","dialogue":[]}';
  const ready = sse([{choices:[{delta:{content:scene},finish_reason:'stop'}], usage:{prompt_tokens:21,completion_tokens:8}}]);
  let clock=0, sequence=0, ended=false;
  const timers=new Map(), gets=[], displayed=[];
  const h=harness({
    Date:{now:()=>clock}, SYNC_URL:'https://fixture.invalid/relay', crypto:{randomUUID:()=>'same-scene'},
    curORModel:()=> 'google/gemini-3.8-flash',
    setTimeout:(fn,ms)=>{const id=++sequence;timers.set(id,{at:clock+ms,fn});return id;},
    clearTimeout:id=>timers.delete(id),
    fetch:async(url,opts)=>{
      if (opts.method!=='POST') {
        gets.push(clock);
        assert.equal(url,'https://fixture.invalid/relay/gen?id=same-scene');
        const responses=[{ok:false,status:404},{ok:true,text:async()=>sse([{choices:[{delta:{content:scene},finish_reason:'length'}]}])},
          {ok:true,text:async()=>ready}];
        return responses[gets.length-1];
      }
      clock=11000;
      let keepalive=true;
      return {ok:true,status:200,body:{getReader:()=>({releaseLock(){},read:async()=>{
        if (keepalive) { keepalive=false; return {value:new TextEncoder().encode(': OPENROUTER PROCESSING\n\n')}; }
        await new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true}));
      }})}};
    }
  });
  const latency={clickedAt:0,attempts:0};
  const request=h.sb.callLlmTask('unchanged',[],{task:'main',onChunk:text=>displayed.push(text),latency})
    .finally(()=>{ended=true;});
  while (!ended) {
    await new Promise(resolve=>setImmediate(resolve));
    if (ended) break;
    const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
    assert.ok(next && next[1].at<120000,'still waiting for the model timeout instead of the completed relay copy');
    timers.delete(next[0]);clock=next[1].at;next[1].fn();
  }
  const result=await request;
  assert.equal(result.text,scene);assert.equal(result.finishReason,'stop');
  assert.deepEqual(gets,[40000,55000,70000]);assert.deepEqual(displayed,[scene]);
  assert.equal(latency.recovered,true);assert.equal(latency.requestToFirstTextMs,null);
  assert.equal(h.calls.filter(c=>c.method==='POST').length,1);
  assert.equal(h.tokens.length,1);assert.equal(timers.size,0);
});
test('an older relay without Server-Timing leaves the upstream header wait unknown', async () => {
  const h=harness({SYNC_URL:'https://fixture.invalid/relay',crypto:{randomUUID:()=>'test-id'}});
  const trace={clickedAt:Date.now(),attempts:1,relayToUpstreamHeadersMs:42};
  const result=await h.sb.callLlmTask('sys',[],{task:'main',json:true,onChunk(){},latency:trace});
  assert(result.text);
  assert.equal(trace.route,'openrouter-relay');
  assert.equal(trace.relayToUpstreamHeadersMs,null);
});
test('live text wins an outstanding archive lookup and a superseded turn cannot play its copy', async () => {
  const archived=sse([{choices:[{delta:{content:'{"narration":"old copy"}'},finish_reason:'stop'}]}]);
  for (const superseded of [false,true]) {
    let releaseLive, releaseGet, current=true, getSignal;
    const displayed=[],latency={attempts:0,clickedAt:Date.now()};
    const h=harness({SYNC_URL:'https://fixture.invalid',crypto:{randomUUID:()=>'same-id'},
      fetch:async(url,options)=>{
        if (options.method!=='POST') {
          getSignal=options.signal;
          return {ok:true,text:()=>new Promise(resolve=>{releaseGet=resolve;})};
        }
        let done=false;
        return {ok:true,status:200,body:{getReader:()=>({releaseLock(){},read:async()=>{
          if (done) return {done:true};
          done=true;return new Promise(resolve=>{releaseLive=()=>resolve({value:new TextEncoder().encode(
            sse([{choices:[{delta:{content:'live text'},finish_reason:'stop'}]}]))});});
        }})}};
      }});
    const work=h.sb.callLlmTask('scene',[],{task:'main',onChunk:t=>displayed.push(t),latency,isCurrent:()=>current});
    await new Promise(resolve=>setImmediate(resolve));
    const probe=[...h.timers].find(([,v])=>v.ms<=40000);
    assert.ok(probe);h.timers.delete(probe[0]);const lookup=probe[1].fn();
    await new Promise(resolve=>setImmediate(resolve));
    if (superseded) {current=false;releaseGet(archived);await lookup;}
    releaseLive();await work;
    if (!superseded) {releaseGet(archived);await lookup;}
    assert.ok(getSignal.aborted);assert.equal(latency.recovered,undefined);
    assert.deepEqual(displayed,superseded?[]:['live text']);
    assert.equal(h.calls.filter(c=>c.method==='POST').length,1);assert.equal(h.timers.size,0);
  }
});
test('state extraction shares the relay without replacing the scene recovery or sending push alerts', async () => {
  const pending = {id:'scene-original',t:1}, notifications = [];
  const h = harness({curORModel:()=> 'google/gemini-3.8-flash',
    SYNC_URL:'https://fixture.invalid/relay',crypto:{randomUUID:()=> 'state-fixture-id'},
    _pendingGen:pending,pushSubB64:()=> 'fixture-push',beginDoneNotif:id=>notifications.push(id)});
  const latency={clickedAt:Date.now(),attempts:0};
  const text=await h.sb.llmSmall('JSON','record this scene',2500,0.3,{task:'state',latency});
  assert.equal(text,'{"state_update":{}}');
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].url,'https://fixture.invalid/relay/gen?id=state-fixture-id');
  assert.equal(h.calls[0].headers['X-OR-Key'],'fixture-only');
  assert.equal(h.calls[0].headers['X-Push-Sub'],undefined);
  assert.equal(h.sb._pendingGen,pending);
  assert.deepEqual(notifications,[]);
  assert.equal(latency.route,'openrouter-relay');
  assert.equal(h.calls[0].body.max_tokens,3524);
});

test('a failed recorder recovers its completed relay archive with no second model request', async () => {
  const transcript=sse([{choices:[{delta:{content:'{"state_update":{"gold":4}}'},finish_reason:'stop'}]},
    {usage:{prompt_tokens:30,completion_tokens:10}}]);
  const h=harness({SYNC_URL:'https://fixture.invalid/relay',fetch:async()=>({ok:true,text:async()=>transcript})});
  const latency={clickedAt:Date.now(),attempts:0};
  assert.equal(await h.sb.llmSmall('JSON','same scene',2500,0.3,
    {task:'state',recoveryId:'state-prior-id',latency}),'{"state_update":{"gold":4}}');
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].method,'GET');
  assert.equal(h.calls[0].body,null);
  assert.deepEqual(h.tokens,[[30,10,false,0]]);
  assert.equal(latency.route,'openrouter-relay-recovered');
  assert.equal(h.timers.size,0);
});

test('archive misses allow an explicit recorder retry while incomplete or unreachable archives stay uncommitted', async () => {
  for(const status of ['missing','incomplete','blocked','offline']) {
    const h=harness({SYNC_URL:'https://fixture.invalid/relay',crypto:{randomUUID:()=> 'state-new-id'},
      fetch:async(_,opts)=> {
        if(opts.method==='POST')return answer();
        if(status==='offline')throw Error('private fixture error');
        return status==='missing'?{ok:false,status:404}:{ok:true,text:async()=>sse([{choices:[{delta:{content:'{"state_update":{}}'},
          ...(status==='blocked'?{finish_reason:'content_filter'}:{})}]}])};
      }});
    const work=h.sb.llmSmall('JSON','same scene',2500,0.3,{task:'state',recoveryId:'state-prior-id'});
    if(status==='missing') {
      assert.equal(await work,'{"state_update":{}}');
      assert.deepEqual(h.calls.map(c=>c.method),['GET','POST']);
    } else {
      await assert.rejects(work,e=> e.recorderNotice && !e.recorderNotice.includes('private fixture'));
      assert.deepEqual(h.calls.map(c=>c.method),['GET']);
    }
    assert.equal(h.timers.size,0);
  }
});

test('thinking controls match model family capabilities', () => {
  const h = harness(), p = model => h.sb.llmRequestProfile('gemini', model, 900, 'state').thinkingConfig;
  assert.equal(p('gemini-3.5-flash').thinkingLevel, 'minimal');
  assert.equal(p('gemini-3.6-flash').thinkingLevel, 'minimal');
  assert.equal(p('gemini-3.8-flash').thinkingLevel, 'low');
  assert.equal(p('gemini-3.1-pro-preview').thinkingLevel, 'low');
  assert.equal(p('gemini-2.5-flash').thinkingBudget, 0);
  assert.equal(p('gemini-2.5-pro').thinkingBudget, 128);
});
test('free mode blocks paid selection and explicit paid fallback before fetch', async () => {
  const h = harness({ FREE_TEST_MODE: true });
  assert.equal((await h.sb.fetchNim('', [])).error.code, 'FREE_TEST_BLOCKED');
  assert.equal((await h.sb.fetchNim('', [], 0.4, 900, null, 'x', 'google/gemini-2.5-pro')).error.code, 'FREE_TEST_BLOCKED');
  assert.equal(h.calls.length, 0); assert.equal(h.timers.size, 0);
});
test('free mode blocks Gemini and NIM before fetch', async () => {
  const h = harness({ FREE_TEST_MODE: true, PROVIDER: 'gemini' });
  assert.equal((await h.sb.fetchGemini('', [])).error.code, 'FREE_TEST_BLOCKED');
  h.sb.PROVIDER = 'nim';
  assert.equal((await h.sb.fetchNim('', [])).error.code, 'FREE_TEST_BLOCKED');
  assert.equal(h.calls.length, 0);
});
test('free model accepts only exact router or provider/model:free ids', () => {
  const h = harness();
  for (const m of ['openrouter/free', 'qwen/qwen3-32b:free']) assert.equal(h.sb.isFreeOpenRouterModel(m), true);
  for (const m of ['openrouter/auto', 'google/gemini-3.5-flash', 'qwen/x:free:paid', 'qwen/x:free ', '../x:free'])
    assert.equal(h.sb.isFreeOpenRouterModel(m), false, m);
});
test('free request carries zero price ceiling and no Google-only routing fields', async () => {
  const h = harness({ FREE_TEST_MODE: true, curORModel: () => 'openrouter/free' });
  const r = await h.sb.callLlmTask('JSON', [{ role: 'user', content: 'test' }], { task: 'probe', maxTok: 128, json: true });
  assert.equal(r.text, '{"state_update":{}}'); assert.equal(h.calls.length, 1);
  const b = h.calls[0].body;
  assert.deepEqual(Object.values(b.provider.max_price), [0, 0, 0, 0]);
  assert.equal(b.provider.allow_fallbacks, false); assert.equal(b.provider.only, undefined);
  assert.equal(b.safety_settings, undefined); assert.equal(b.reasoning, undefined);
  assert.equal(b.max_tokens, 128); assert.equal(b.response_format.type, 'json_object');
  assert.equal(h.timers.size, 0);
});
test('a lost legacy Gemini relay connection retains its original id without starting a paid fallback', async () => {
  const h = harness({ curORModel: () => 'google/gemini-3.6-flash',
    SYNC_URL: 'https://fixture.invalid/relay', crypto: { randomUUID: () => 'fixture-original' },
    fetch: async () => { throw new Error('Failed to fetch'); } });
  const r = await h.sb.fetchNim('scene', [{role:'user',content:'continue'}], 0.7, 4000, () => {});
  assert.equal(h.calls.length, 1);
  assert.equal(r.relayId, 'fixture-original');
  assert.equal(r.error.code, 'NETWORK_ERROR');
  assert.equal(h.timers.size, 0);
});
test('Flint free main relay reserves output room without disabling mandatory reasoning', async () => {
  const h = harness({ FREE_TEST_MODE: true, curORModel: () => 'recursive/flint-v1.0:free',
    SYNC_URL: 'https://fixture.invalid/relay', crypto: { randomUUID: () => 'fixture-flint-main' } });
  const chunks = [];
  const r = await h.sb.fetchNim('JSON', [{ role: 'user', content: 'continue' }], 0.7, 4000,
    text => chunks.push(text), h.sb.NIM_MODEL, null, 0, { task: 'main', json: true });
  assert.equal(r.text, '{"state_update":{}}'); assert.equal(h.calls.length, 1);
  assert.equal(chunks.at(-1), r.text); assert.equal(h.timers.size, 0);
  const c = h.calls[0], b = c.body;
  assert.equal(c.url, 'https://fixture.invalid/relay/gen?id=fixture-flint-main');
  assert.equal(b.model, 'recursive/flint-v1.0:free'); assert.equal(b.max_tokens, 16000);
  assert.equal(b.response_format.type, 'json_object'); assert.equal(b.provider.allow_fallbacks, false);
  assert.deepEqual(Object.values(b.provider.max_price), [0, 0, 0, 0]);
  for (const field of ['reasoning', 'reasoning_effort', 'thinking', 'thinkingConfig', 'safety_settings'])
    assert.equal(b[field], undefined, field + ' must not be sent to Flint');
  assert.equal(b.provider.only, undefined); assert.equal(b.models, undefined);
});
test('Flint state request gets bounded reasoning room while its probe remains 128 tokens', async () => {
  const h = harness({ FREE_TEST_MODE: true, curORModel: () => 'recursive/flint-v1.0:free' });
  const state = await h.sb.llmSmall('JSON', 'record this turn', 2500, 0.3);
  assert.equal(state, '{"state_update":{}}');
  const probe = await h.sb.callLlmTask('JSON', [{ role: 'user', content: 'probe' }],
    { task: 'probe', maxTok: 128, json: true });
  assert.equal(probe.text, '{"state_update":{}}'); assert.equal(h.calls.length, 2);
  assert.deepEqual(h.calls.map(c => c.body.max_tokens), [6596, 128]);
  for (const { body } of h.calls) {
    assert.equal(body.model, 'recursive/flint-v1.0:free'); assert.equal(body.reasoning, undefined);
    assert.equal(body.provider.allow_fallbacks, false);
    assert.deepEqual(Object.values(body.provider.max_price), [0, 0, 0, 0]);
  }
  assert.equal(h.timers.size, 0);
});
test('Flint allowance respects the output ceiling and exact model scope without retrying failures', async () => {
  const fixtures = [
    { model: 'recursive/flint-v1.0:free', task: 'state', requested: 32768, expected: 32768 },
    { model: 'recursive/flint-v1.0:free', task: 'main', requested: 99999, expected: 32768 },
    { model: 'recursive/flint-v1.0', task: 'main', requested: 4000, expected: 4000, free: false },
    { model: 'recursive/flint-v1.0-extra:free', task: 'main', requested: 4000, expected: 4000 },
    { model: 'openrouter/free', task: 'state', requested: 2500, expected: 2500 }
  ];
  for (const fixture of fixtures) {
    const h = harness({ FREE_TEST_MODE: fixture.free !== false, curORModel: () => fixture.model,
      fetch: async () => ({ ok: false, status: 429, json: async () => ({ error: { message: 'fixture limit' } }) }) });
    const r = await h.sb.callLlmTask('JSON', [], { task: fixture.task, maxTok: fixture.requested, json: true });
    assert.equal(r.error.code, 429); assert.equal(h.calls.length, 1, fixture.model + ' must not retry or fall back');
    assert.equal(h.calls[0].body.model, fixture.model);
    assert.equal(h.calls[0].body.max_tokens, fixture.expected, fixture.model + ' ' + fixture.task);
    assert.equal(h.calls[0].body.reasoning, undefined); assert.equal(h.timers.size, 0);
    if (fixture.free !== false) {
      assert.equal(r.error.retryable, false); assert.equal(r.error.freeTest, true);
      assert.deepEqual(Object.values(h.calls[0].body.provider.max_price), [0, 0, 0, 0]);
    }
  }
});
test('Nemotron free main relay disables reasoning without expanding its 4000-token budget', async () => {
  const model = 'nvidia/nemotron-3.5-super-vl:free';
  const h = harness({ FREE_TEST_MODE: true, curORModel: () => model,
    SYNC_URL: 'https://fixture.invalid/relay', crypto: { randomUUID: () => 'fixture-nemotron-main' } });
  const chunks = [];
  const r = await h.sb.fetchNim('JSON', [{ role: 'user', content: 'continue' }], 0.7, 4000,
    text => chunks.push(text), h.sb.NIM_MODEL, null, 0, { task: 'main', json: true });
  assert.equal(r.text, '{"state_update":{}}'); assert.equal(chunks.at(-1), r.text);
  assert.equal(h.calls.length, 1); assert.equal(h.timers.size, 0);
  const c = h.calls[0], b = c.body;
  assert.equal(c.url, 'https://fixture.invalid/relay/gen?id=fixture-nemotron-main');
  assert.equal(b.model, model); assert.equal(b.max_tokens, 4000);
  assert.deepEqual(b.reasoning, { enabled: false }); assert.equal(b.response_format.type, 'json_object');
  assert.equal(b.provider.allow_fallbacks, false);
  assert.deepEqual(Object.values(b.provider.max_price), [0, 0, 0, 0]);
  for (const field of ['reasoning_effort', 'thinkingConfig', 'safety_settings', 'models']) assert.equal(b[field], undefined);
  assert.equal(b.provider.only, undefined);
});
test('Nemotron state and probe stay JSON while a summary retains its plain-text response contract', async () => {
  const responses = ['{"state_update":{"gold":5}}', '이전 장면의 사건과 약속을 기록한다.', '{"ok":true}'];
  const h = harness({ FREE_TEST_MODE: true, curORModel: () => 'nvidia/nemotron-3.5-super-vl:free',
    fetch: async () => answer(responses.shift()) });
  assert.equal(await h.sb.llmSmall('JSON', 'record this turn', 2500, 0.3), '{"state_update":{"gold":5}}');
  const summary = await h.sb.callLlmTask('Summarize in plain text', [{ role: 'user', content: 'past scenes' }],
    { task: 'summary', maxTok: 2600, json: false });
  assert.equal(summary.text, '이전 장면의 사건과 약속을 기록한다.');
  const probe = await h.sb.callLlmTask('JSON', [{ role: 'user', content: 'probe' }],
    { task: 'probe', maxTok: 128, json: true });
  assert.equal(probe.text, '{"ok":true}'); assert.equal(h.calls.length, 3);
  assert.deepEqual(h.calls.map(c => c.body.max_tokens), [2500, 2600, 128]);
  assert.equal(h.calls[0].body.response_format.type, 'json_object');
  assert.equal(h.calls[1].body.response_format, undefined);
  assert.equal(h.calls[2].body.response_format.type, 'json_object');
  for (const { body } of h.calls) {
    assert.deepEqual(body.reasoning, { enabled: false }); assert.equal(body.provider.allow_fallbacks, false);
    assert.deepEqual(Object.values(body.provider.max_price), [0, 0, 0, 0]);
  }
  assert.equal(h.timers.size, 0);
});
test('Nemotron reasoning override is exact and leaves paid models, other NVIDIA models and NIM unchanged on errors', async () => {
  const target = 'nvidia/nemotron-3.5-super-vl:free';
  const fixtures = [
    { model: target, free: true, off: true },
    { model: target, free: false, off: true },
    { model: 'nvidia/nemotron-3.5-super-vl', free: false },
    { model: 'nvidia/nemotron-3-super:free', free: true },
    { model: target, free: false, provider: 'nim' }
  ];
  for (const fixture of fixtures) {
    const provider = fixture.provider || 'openrouter';
    const h = harness({ PROVIDER: provider, FREE_TEST_MODE: fixture.free,
      curORModel: () => fixture.model, NIM_MODEL: fixture.model,
      fetch: async () => ({ ok: false, status: 429, json: async () => ({ error: { message: 'fixture limit' } }) }) });
    const r = await h.sb.callLlmTask('JSON', [], { task: 'state', maxTok: 2500, json: true });
    assert.equal(r.error.code, 429); assert.equal(h.calls.length, 1); assert.equal(h.timers.size, 0);
    const b = h.calls[0].body;
    assert.equal(b.model, fixture.model); assert.equal(b.max_tokens, 2500);
    assert.deepEqual(b.reasoning, fixture.off ? { enabled: false } : undefined);
    assert.equal(b.safety_settings, undefined); assert.equal(b.thinkingConfig, undefined);
    if (provider === 'openrouter' && fixture.model.endsWith(':free')) {
      assert.equal(r.error.retryable, false); assert.equal(b.provider.allow_fallbacks, false);
      assert.deepEqual(Object.values(b.provider.max_price), [0, 0, 0, 0]);
      assert.equal(b.provider.only, undefined);
    } else assert.equal(b.provider, undefined);
  }
});
test('free quota error performs one request and forbids retry', async () => {
  const h = harness({ FREE_TEST_MODE: true, curORModel: () => 'qwen/example:free',
    fetch: async () => ({ ok: false, status: 429, json: async () => ({ error: { message: 'rate limit' } }) }) });
  const r = await h.sb.fetchNim('', []);
  assert.equal(r.error.code, 429); assert.equal(r.error.retryable, false); assert.equal(r.error.freeTest, true);
  assert.equal(h.calls.length, 1); assert.equal(h.timers.size, 0);
});
test('HTTP 429 preserves provider cause and Retry-After while remaining a single free request', async () => {
  const h = harness({ FREE_TEST_MODE: true, curORModel: () => 'openrouter/free',
    fetch: async () => ({ ok: false, status: 429,
      headers: { get: name => name.toLowerCase() === 'retry-after' ? '30' : null },
      json: async () => ({ error: { code: 429, message: 'Provider returned error', metadata: {
        provider_name: 'Fixture Provider', raw: 'Free model is temporarily rate-limited upstream.'
      } } }) }) });
  const r = await h.sb.callLlmTask('JSON', [{ role: 'user', content: 'probe' }], { task: 'probe', maxTok: 128, json: true });
  assert.equal(r.error.code, 429); assert.equal(r.error.httpStatus, 429);
  assert.equal(r.error.message, 'Provider returned error');
  assert.equal(r.error.detail, 'Free model is temporarily rate-limited upstream.');
  assert.equal(r.error.provider, 'Fixture Provider'); assert.equal(r.error.retryAfter, '30');
  assert.equal(r.error.retryable, false); assert.equal(r.error.freeTest, true);
  assert.equal(h.calls.length, 1); assert.equal(h.timers.size, 0);
  assert.deepEqual(Object.values(h.calls[0].body.provider.max_price), [0, 0, 0, 0]);
});
test('SSE 429 retains nested error detail and retry guidance without becoming success or retrying', async () => {
  const h = harness({ FREE_TEST_MODE: true, curORModel: () => 'fixture/model:free', fetch: async () => {
    const response = stream(sse([{ error: { code: 429, message: 'Provider returned error', metadata: {
      provider_name: 'Fixture SSE Provider',
      raw: JSON.stringify({ error: { message: 'Upstream free capacity is exhausted.' } })
    } } }]));
    response.headers = { get: name => name.toLowerCase() === 'retry-after' ? '5' : null };
    return response;
  } });
  const r = await h.sb.fetchNim('', []);
  assert.equal(r.error.code, 429); assert.equal(r.error.detail, 'Upstream free capacity is exhausted.');
  assert.equal(r.error.provider, 'Fixture SSE Provider'); assert.equal(r.error.retryAfter, '5');
  assert.equal(r.error.retryable, false); assert.equal(r.text, '');
  assert.equal(h.calls.length, 1); assert.equal(h.timers.size, 0);
});
test('provider diagnostics redact configured fake keys and bearer credentials in both message and detail', async () => {
  const orKey = 'fixture-or-secret-7b5f0c8e', geminiKey = 'fixture-gemini-secret-c4a1d93f';
  const bearer = 'fixture-bearer-private-abcdef0123456789';
  const h = harness({ FREE_TEST_MODE: true, curORModel: () => 'openrouter/free',
    OPENROUTER_KEY: orKey, API_KEY: geminiKey,
    fetch: async () => ({ ok: false, status: 429, json: async () => ({ error: {
      message: `Rate limited: ${orKey}; Authorization: Bearer ${bearer}`,
      metadata: { provider_name: 'Fixture', raw: `Upstream limit for ${geminiKey}; ${orKey}` }
    } }) }) });
  const r = await h.sb.fetchNim('', []), rendered = JSON.stringify(r.error);
  for (const secret of [orKey, geminiKey, bearer]) assert(!rendered.includes(secret), 'credential leaked into provider error');
  assert.match(r.error.message, /Rate limited/); assert.match(r.error.detail, /Upstream limit/);
  assert.equal(h.calls.length, 1); assert.equal(h.timers.size, 0);
});
test('diagnostic metadata extracts only an error message and never dumps request headers or prompts', async () => {
  const privatePrompt = 'fixture-private-player-history-do-not-export';
  const privateHeader = 'fixture-private-header-value-do-not-export';
  const h = harness({ FREE_TEST_MODE: true, curORModel: () => 'openrouter/free',
    fetch: async () => ({ ok: false, status: 429, json: async () => ({ error: {
      message: 'Provider returned error', metadata: { provider_name: 'Fixture', raw: {
        error: { message: 'Free request limit reached.' },
        request: { headers: { Authorization: 'Bearer ' + privateHeader }, messages: [{ content: privatePrompt }] }
      } }
    } }) }) });
  const r = await h.sb.fetchNim('', []), serialized = JSON.stringify(r.error);
  assert.equal(r.error.detail, 'Free request limit reached.');
  for (const value of [privatePrompt, privateHeader, 'Authorization', 'messages']) assert(!serialized.includes(value), 'request data leaked in error metadata');
  const noMessage = h.sb.providerErrorDetails({ metadata: { raw: { request: { headers: { secret: privateHeader }, prompt: privatePrompt } } } });
  assert(!JSON.stringify(noMessage).includes(privateHeader)); assert(!JSON.stringify(noMessage).includes(privatePrompt));
  assert(!noMessage.detail, 'unrecognized object should not be serialized as a diagnostic');
});
test('midstream errors remain errors even after partial text', async () => {
  const h = harness({ FREE_TEST_MODE: true, curORModel: () => 'openrouter/free', fetch: async () => stream(sse([
    { choices: [{ delta: { content: '{"narration":"부분' } }] }, { error: { code: 503, message: 'upstream failed' } }
  ])) });
  const chunks = [], r = await h.sb.fetchNim('', [], 0.4, 4000, t => chunks.push(t));
  assert.equal(r.error.code, 503); assert.equal(r.text, '{"narration":"부분');
  assert.equal(chunks.length, 1); assert.equal(h.calls.length, 1);
});
test('SSE parser preserves split UTF-8, CRLF and unterminated final event', async () => {
  const h = harness({ fetch: async () => stream(sse([{ choices: [{ delta: { content: '한글🙂' } }] }], false), 1) });
  const r = await h.sb.fetchNim('', []);
  assert.equal(r.text, '한글🙂'); assert.equal(r.error, undefined);
});
test('SSE multiline data and comments parse through stored transcript path', () => {
  const h = harness();
  const r = h.sb.parseSseTranscript(': ping\r\nevent: message\r\ndata: {"choices":[{\r\ndata: "delta":{"content":"기록"}}]}');
  assert.equal(r.text, '기록'); assert.equal(r.error, undefined);
});
test('stored stream containing an error cannot become a completed recovery', () => {
  const h = harness(), r = h.sb.parseSseTranscript(sse([
    { choices: [{ delta: { content: '{"narration":"부분"}' } }] }, { error: { message: 'failed' } }
  ]));
  assert.equal(r.text, ''); assert.equal(r.error.message, 'failed'); assert(r.partialText);
});
test('Gemini emits every text part but excludes thought content and normalizes usage', async () => {
  const h = harness({ PROVIDER: 'gemini', fetch: async () => stream(sse([
    { candidates: [{ content: { parts: [{ thought: true, text: 'hidden' }, { text: '{"narration":' }, { text: '"한글"}' }] } }] },
    { candidates: [{ finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 12, thoughtsTokenCount: 5, cachedContentTokenCount: 20 } }
  ], false), 2) });
  const r = await h.sb.fetchGemini('JSON', [{ role: 'user', content: 'continue' }], 0.9, 4000, true, () => {});
  assert.equal(r.text, '{"narration":"한글"}'); assert.equal(r.usage.completion_tokens, 17);
  assert.equal(r.usage.completion_tokens_details.reasoning_tokens, 5); assert.equal(r.usage.prompt_tokens_details.cached_tokens, 20);
  assert.equal(r.modelUsed, 'gemini-3.5-flash'); assert(r.timing.total >= 0);
  const c = h.calls[0]; assert(!c.url.includes('key=')); assert.equal(c.headers['x-goog-api-key'], 'fixture-only');
  assert.deepEqual(c.body.contents.at(-1), {role:'model',parts:[{text:'{"narration":"'}]});
  assert.equal(c.body.generationConfig.responseMimeType, undefined);
  assert.equal(c.body.generationConfig.thinkingConfig.thinkingLevel, 'minimal');
});
test('Gemini 3.8 is routed via OpenRouter to Google Vertex BYOK', async () => {
  const h = harness({ PROVIDER: 'openrouter', curORModel: () => 'google/gemini-3.8-flash' });
  const r = await h.sb.fetchNim('system', [{ role: 'user', content: 'play' }], 0.9, 4000, null,
    h.sb.NIM_MODEL, null, 0, { task:'main', json:true });
  assert.equal(r.modelUsed,'google/gemini-3.8-flash');
  assert.equal(h.calls.length,1);
  const c = h.calls[0];
  assert.equal(c.url,'https://fixture.invalid/openrouter');
  assert.equal(c.headers.Authorization,'Bearer fixture-only');
  assert.equal(c.body.model,'google/gemini-3.8-flash');
  assert.equal(c.body.provider.only[0],'google-vertex');
  assert.equal(c.body.provider.allow_fallbacks,false);
  assert.equal(c.body.response_format,undefined);
  assert.equal(c.body.reasoning.effort,'minimal');
  assert.equal(c.body.temperature,undefined);
  assert.equal(c.body.top_p,undefined);
  assert.equal(c.body.stream,true);
});
test('a rejected recorder parameter cannot strip the original settings from the next Gemini scene', async () => {
  for (const message of ['Unknown field "response_format"', 'Request blocked by safety policy',
    'Invalid parameter safety_settings[0].threshold', 'Unknown field "safety_settings.category"']) {
    let requests = 0;
    const h = harness({ curORModel: () => 'google/gemini-3.8-flash', fetch: async () =>
      ++requests === 1 ? { ok: false, status: 400, json: async () => ({ error: { message } }) } : answer() });
    const recorder = await h.sb.callLlmTask('record', [], { task: 'state', json: true });
    await h.sb.callLlmTask('scene', [], { task: 'main' });
    assert.equal(h.calls.length, 2, message);
    assert.equal(recorder.error?.code, 400);
    assert.equal(h.calls[0].body.safety_settings.length, 5);
    assert.deepEqual(h.calls[1].body.safety_settings, h.calls[0].body.safety_settings);
  }
});
test('an explicitly unsupported settings field is omitted only on that request’s one compatibility retry', async () => {
  const fieldError = { message: 'Provider returned error', metadata: { raw: { error: { message: 'Unknown name "safetySettings"' } } } };
  const h = harness({ curORModel: () => 'google/gemini-3.8-flash', fetch: async () => h.calls.length <= 2
    ? { ok: false, status: 400, json: async () => ({ error: fieldError }) }
    : answer() });
  const first = await h.sb.callLlmTask('scene', [], { task: 'main' });
  assert.equal(first.error?.code, 400);
  assert.equal(h.calls.length, 2);
  const [original, retry] = h.calls;
  const { safety_settings, ...otherFields } = original.body;
  assert.equal(safety_settings.length, 5);
  assert.deepEqual(retry.body, otherFields);
  await h.sb.callLlmTask('scene', [], { task: 'main' });
  assert.deepEqual(h.calls[2].body, original.body);
});
test('native scene prefill joins continuations during playback and leaves the recorder independent', async () => {
  const chunks = [], h = harness({PROVIDER:'gemini',fetch:async () => stream(sse([
    {candidates:[{content:{parts:[{text:'창문이 '}]}}]},
    {candidates:[{content:{parts:[{text:'열렸다.","dialogue":[]}'}]},finishReason:'STOP'}]}
  ]))});
  const r = await h.sb.callLlmTask('scene',[{role:'user',content:'continue'}],
    {task:'main',json:true,onChunk:text=>chunks.push(text)});
  assert.equal(chunks[0],'{"narration":"창문이 ');
  assert.equal(chunks.at(-1),r.text);
  assert.deepEqual(JSON.parse(r.text),{narration:'창문이 열렸다.',dialogue:[]});
  await h.sb.callLlmTask('record',[{role:'user',content:'record'}],{task:'state',json:true});
  assert.equal(h.calls[1].body.contents.at(-1).role,'user');
  assert.equal(h.calls[1].body.generationConfig.responseMimeType,'application/json');
});
test('Vertex state recorder requests JSON, ordinary text requests keep text output', async () => {
  const h = harness({curORModel:()=>'google/gemini-3.8-flash'});
  await h.sb.callLlmTask('JSON',[],{task:'state',json:true});
  await h.sb.callLlmTask('plain text',[],{task:'summary'});
  assert.deepEqual(h.calls[0].body.response_format,{type:'json_object'});
  assert.equal(h.calls[1].body.response_format,undefined);
});

test('a Vertex recorder format retry receives healed JSON without changing the next scene request', async () => {
  const record = '{"state_update":{"gold":4},"chronicle":["동전 네 개를 받았다"]}';
  const h = harness({ curORModel: () => 'google/gemini-3.8-flash', SYNC_URL:'https://fixture.invalid/relay',
    crypto:{randomUUID:()=>'state-fixture-id'}, fetch: async (_url, options) => {
      if (JSON.parse(options.body).stream) return answer();
      return { ok:true, status:200, json:async()=>({ choices:[{ message:{content:record}, finish_reason:'stop' }],
        usage:{prompt_tokens:8,completion_tokens:12} }) };
    } });
  const scene = { task:'main', json:true, onChunk(){} };
  await h.sb.callLlmTask('scene',[],scene);
  await h.sb.llmSmall('record','same scene',2500,0.3,{task:'state'});
  const latency = {clickedAt:Date.now(),attempts:0};
  assert.equal(await h.sb.llmSmall('record','same scene',2500,0.3,{task:'state',repairJson:true,latency}),record);
  assert.equal(latency.recordFinish,'stop');
  assert.equal(latency.recordChars,record.length);
  assert.ok(!JSON.stringify(latency).includes('동전 네 개를 받았다'));
  await h.sb.callLlmTask('scene',[],{...scene,repairJson:true});
  assert.equal(h.calls.length,4);
  const [before, normal, repair, after] = h.calls;
  assert.match(normal.url,/\/gen\?id=/);
  assert.equal(repair.url,h.sb.OPENROUTER_URL);
  assert.equal(repair.headers.Authorization,'Bearer fixture-only');
  assert.equal(repair.headers['X-OR-Key'],undefined);
  const {stream_options,...stateBody} = normal.body;
  const format = repair.body.response_format;
  assert.equal(format.type,'json_schema');
  assert.equal(format.json_schema.strict,true);
  assert.deepEqual(format.json_schema.schema.required,['state_update']);
  assert.equal(format.json_schema.schema.additionalProperties,false);
  assert.deepEqual(format.json_schema.schema.properties.state_update,{type:'object',additionalProperties:true});
  assert.deepEqual(format.json_schema.schema.properties.choices,{type:'array',items:{type:'string'}});
  assert.deepEqual(format.json_schema.schema.properties.chronicle,{type:'array',items:{type:'string'}});
  assert.deepEqual(format.json_schema.schema.properties.transactions,{type:'array',items:{type:'object',additionalProperties:true}});
  assert.deepEqual(repair.body,{...stateBody,response_format:format,stream:false,plugins:[{id:'response-healing'}]});
  assert.deepEqual(h.tokens[2],[8,12,false,0]);
  assert.deepEqual(after.body,before.body);
  assert.equal(after.url,before.url);
});

test('a recorder JSON repair never accepts an incomplete or filtered reply', async () => {
  for (const [finish, expected] of [[undefined,/INCOMPLETE_RESPONSE/], ['length',/출력 한도/], ['content_filter',/차단/]]) {
    const h=harness({curORModel:()=> 'google/gemini-3.8-flash',fetch:async()=>({ok:true,status:200,json:async()=>({
      choices:[{message:{content:'{"state_update":{"gold":900}}'},finish_reason:finish}]
    })})});
    await assert.rejects(h.sb.llmSmall('JSON','record this scene',2500,0.3,{task:'state',repairJson:true}),expected);
    assert.equal(h.calls.length,1);
  }
});
test('native Gemini finishes on the terminal candidate with usage even if HTTP stays open', async () => {
  const event = {candidates:[{content:{parts:[{text:'완료'}]},finishReason:'STOP'}],
    usageMetadata:{candidatesTokenCount:3}};
  let reads=0, cancelled=false;
  const h=harness({PROVIDER:'gemini',fetch:async()=>({ok:true,body:{getReader:()=>({
    read:async()=>{ if (++reads>1) throw new Error('idle connection after final event');
      return {done:false,value:new TextEncoder().encode(sse([event],false)+'\n\n')}; },
    cancel:async()=>{cancelled=true;},releaseLock(){}
  })}})});
  const r=await h.sb.callLlmTask('JSON',[],{task:'state',json:true});
  assert.equal(r.text,'완료'); assert.equal(r.usage.completion_tokens,3);
  assert.equal(reads,1); assert.equal(cancelled,true);
});
test('Gemini thinking compatibility is retried once and cached per model', async () => {
  let count = 0;
  const h = harness({ PROVIDER: 'gemini', fetch: async () => ++count === 1
    ? { ok: false, status: 400, json: async () => ({ error: { message: 'thinkingLevel not supported' } }) }
    : stream(sse([{ candidates: [{ content: { parts: [{ text: '{}' }] }, finishReason: 'STOP' }] }])) });
  const latency = { clickedAt: Date.now(), attempts: 0 };
  const r = await h.sb.fetchGemini('', [], 0.4, 900, true, null, { latency });
  assert.equal(r.text, '{}'); assert.equal(h.calls.length, 2);
  assert.equal(latency.attempts, 2);
  assert(h.calls[0].body.generationConfig.thinkingConfig); assert.equal(h.calls[1].body.generationConfig.thinkingConfig, undefined);
  h.sb.GEMINI_MODEL = 'gemini-3.8-flash';
  await h.sb.fetchGemini('', [], 0.4, 900, true);
  assert.equal(h.calls[2].body.generationConfig.thinkingConfig.thinkingLevel, 'low');
});
test('small state extraction refuses a token-truncated response', async () => {
  const h = harness({ fetch: async () => answer('{"state_update":{}}', 'length') });
  assert.equal(await h.sb.llmSmall('', 'test', 2500, 0.3), null);
  await assert.rejects(h.sb.llmSmall('', 'test', 2500, 0.3, {task:'state'}), /출력 한도/);
  assert.equal(h.calls[0].body.max_tokens, 3524);
});
const limitedVertex = (hint='', detail='Resource exhausted. Please try again later.') => ({
  ok:false, status:429, headers:new Headers(hint?{'Retry-After':hint}:{}),
  json:async()=>({error:{code:429,message:'Provider returned error',
    metadata:{provider_name:'Google Vertex',raw:JSON.stringify({error:{message:detail}})}}})
});
function capacityHarness(replies, extra={}) {
  let clock=Date.UTC(2026,11,15);
  const delays=[];
  const h=harness({curORModel:()=>'google/gemini-3.8-flash', SYNC_URL:'https://fixture.invalid/relay',
    crypto:{randomUUID:()=> 'capacity-id'},Date:class extends Date {static now(){return clock;}},
    fetch:async()=>{assert.ok(replies.length);return replies.shift();}, ...extra});
  const schedule=h.sb.setTimeout;
  h.sb.setTimeout=(fn,ms)=>{
    if(ms>=20000)return schedule(fn,ms);
    delays.push(ms);
    queueMicrotask(()=>{clock+=ms;fn();});
    return -1;
  };
  return {...h,delays,trace:{clickedAt:clock,attempts:0}};
}
test('Vertex temporary HTTP 429 waits for Retry-After and keeps the same scene and route',async()=>{
  const h=capacityHarness([limitedVertex('7'),answer('ok')]), parts=[];
  const r=await h.sb.callLlmTask('S',[{role:'user',content:'U'}],{task:'main',onChunk:s=>parts.push(s),latency:h.trace});
  assert.equal(r.text,'ok'); assert.equal(h.calls.length,2);
  assert.equal(h.trace.attempts,2); assert.equal(h.trace.capacityRetries,1);
  assert.deepEqual(h.delays,[7000]); assert.equal(h.trace.capacityWaitMs,7000);
  assert.deepEqual(parts,['ok']); assert.equal(h.tokens.length,1);
  assert.deepEqual(h.calls[0].body,h.calls[1].body);
  assert.ok(h.calls.every(q=>q.url.includes('/gen?id=')&&q.method==='POST'));
  assert.equal(h.timers.size,0);
});
test('Vertex recorder retries only the rejected recorder and stops at two waits',async()=>{
  const h=capacityHarness([limitedVertex(),limitedVertex(),limitedVertex()]);
  await assert.rejects(h.sb.llmSmall('S','R',2500,.3,{task:'state',repairJson:true,json:true,latency:h.trace}),/429/);
  assert.equal(h.calls.length,3); assert.equal(h.delays.length,2);
  assert.ok(h.delays[0]>=2000 && h.delays[0]<2500 && h.delays[1]>=4000 && h.delays[1]<4500);
  assert.equal(h.trace.capacityRetries,2);
  assert.ok(h.calls.every(c=>c.url===h.sb.OPENROUTER_URL && !c.body.stream));
  assert.equal(h.tokens.length,0); assert.equal(h.timers.size,0);
});
test('changing game, model or key during a capacity delay cancels the retry',async()=>{
  for(const kind of ['game','model','key']){
    const h=capacityHarness([limitedVertex(),answer()]);
    let active=true;
    const original=h.sb.setTimeout;
    h.sb.setTimeout=(fn,ms)=>original(()=>{
      if(kind==='game')active=false;
      if(kind==='model')h.sb.curORModel=()=>'other';
      if(kind==='key')h.sb.OPENROUTER_KEY='changed';
      fn();
    },ms);
    const r=await h.sb.callLlmTask('S',[],{task:'main',isCurrent:()=>active});
    assert.equal(r.error.code,'CANCELLED'); assert.equal(h.calls.length,1); assert.equal(h.timers.size,0);
  }
});
test('no replay for daily limits, long server cooldowns, other models, probes, or a started stream',async()=>{
  for(const [reply,options,extra] of [
    [limitedVertex('','Daily quota exceeded. Please try again later.'),{},{}],
    [limitedVertex('120'),{},{}], [limitedVertex(),{task:'probe'},{}],
    [limitedVertex(),{task:'summary'},{}], [limitedVertex(),{},{curORModel:()=>'google/gemini-3.5-flash'}],
    [stream(sse([{choices:[{delta:{content:'started'}}]},{error:{code:429,message:'Resource exhausted. Please try again later.'}}])),{},{}]
  ]){
    const h=capacityHarness([reply],extra);
    const r=await h.sb.callLlmTask('S',[],{task:'main',...options});
    assert.equal(r.error.code,429); assert.equal(h.calls.length,1); assert.deepEqual(h.delays,[]);
    assert.equal(h.timers.size,0);
  }
});
test('recorder rate-limit notice keeps the HTTP reason without exposing provider details', async () => {
  const h = harness({fetch:async () => ({ok:false,status:429,
    json:async () => ({error:{message:'private fixture detail'}})})});
  await assert.rejects(h.sb.llmSmall('', 'test', 2500, 0.3, {task:'state'}), error =>
    /API 요청 한도.*429/.test(error.recorderNotice) && !error.recorderNotice.includes('private'));
  assert.equal(h.calls.length,1);
});
test('NIM utility retains requested limit and receives no OpenRouter-only fields', async () => {
  const h = harness({ PROVIDER: 'nim' }); await h.sb.llmSmall('', 'test', 900, 0.3);
  assert.equal(h.calls[0].url, 'https://fixture.invalid/nim');
  assert.equal(h.calls[0].body.max_tokens, 900); assert.equal(h.calls[0].body.provider, undefined);
});
test('paid Google route preserves Vertex preference and Flash 2.5 reasoning off', async () => {
  const h = harness({ curORModel: () => 'google/gemini-2.5-flash' });
  await h.sb.fetchNim('', [], 0.3, 2500);
  assert.deepEqual(Array.from(h.calls[0].body.provider.only), ['google-vertex']);
  assert.equal(h.calls[0].body.reasoning.enabled, false); assert.equal(h.calls[0].body.max_tokens, 2500);
});
test('stale task is rejected without any provider request', async () => {
  const h = harness(); const opts = { isCurrent: () => false };
  assert.equal((await h.sb.callLlmTask('', [], opts)).error.code, 'CANCELLED');
  h.sb.PROVIDER = 'gemini';
  assert.equal((await h.sb.callLlmTask('', [], opts)).error.code, 'CANCELLED');
  assert.equal(h.calls.length, 0);
});
test('empty or malformed streams cannot masquerade as success', async () => {
  const h = harness({ fetch: async () => stream('data: [DONE]\n\n') });
  assert.equal((await h.sb.fetchNim('', [])).error.code, 'EMPTY_RESPONSE');
  const h2 = harness({ fetch: async () => stream('data: {broken}\n\n') });
  assert.equal((await h2.sb.fetchNim('', [])).error.code, 'INVALID_STREAM');
});

test('DONE finishes even when the connection stays open and later fails', async () => {
  const bytes = new TextEncoder().encode(sse([{ choices: [{ delta: {content:'complete'}, finish_reason:'stop' }] }]));
  let reads = 0;
  const h = harness({ fetch: async () => ({ ok:true, body:{ getReader:() => ({
    read:async () => { if (reads++) throw new Error('connection closed late'); return {value:bytes,done:false}; },
    releaseLock() {}
  }) } }) });
  const r = await h.sb.fetchNim('', []);
  assert.equal(r.text, 'complete');
  assert.equal(reads, 1);
});

test('paid Flash never resends a rejected API key to a second model', async () => {
  const h = harness({ curORModel:() => 'google/gemini-3.6-flash',
    fetch:async () => ({ok:false,status:401,json:async () => ({error:{message:'Invalid API key'}})}) });
  const r = await h.sb.fetchNim('', []);
  assert.equal(h.calls.length, 1);
  assert.equal(r.error.code, 401);
  assert.equal(r.error.retryable, false);
});

test('paid Flash overload issues a single dispatch and leaves retries to the player', async () => {
  const h = harness({ curORModel: () => 'google/gemini-3.6-flash',
    fetch: async () => ({ ok: false, status: 503, json: async () => ({ error: { message: 'Unavailable' } }) }) });
  const result = await h.sb.fetchNim('', []);
  assert.equal(result.error.code, 503);
  assert.equal(result.error.retryable, false);
  assert.equal(h.calls.length, 1);
  assert.equal(h.timers.size, 0);
});

test('ongoing scene and recorder output survive their initial deadline on both transports', async () => {
  for (const provider of ['openrouter', 'gemini']) for (const task of ['main','state']) {
    let now = 0, id = 0;
    const timers = new Map();
    const advance = ms => {
      now += ms;
      for (const [key, timer] of [...timers]) if (timer.due <= now) {
        timers.delete(key); timer.fn();
      }
    };
    const h = harness({ PROVIDER:provider, Date:{now:() => now},
      setTimeout:(fn,ms) => { timers.set(++id,{fn,due:now+ms}); return id; },
      clearTimeout:key => timers.delete(key),
      fetch: async (_,opts) => {
        let n=0;
        return {ok:true,body:{getReader:() => ({releaseLock(){},read:async () => {
          if (n === 2) return {done:true};
          const delays = task === 'state' ? [35000, 15000] : [70000, 60000];
          advance(delays[n++]);
          opts.signal.throwIfAborted();
          const ev = provider === 'gemini' ? {candidates:[{content:{parts:[{text:'ok'}]}}]} : {choices:[{delta:{content:'ok'}}]};
          return {value:new TextEncoder().encode('data: '+JSON.stringify(ev)+'\n\n'),done:false};
        }})}};
      }
    });
    const r = await h.sb.callLlmTask('', [], {task});
    assert.equal(r.text,'okok',provider + ' ' + task);
    assert.equal(timers.size,0);
  }
});

test('only real main progress extends the timeout and the overall cap still applies', () => {
  for (const [task,initialProgress,deadline] of [['main',0,120000], ['probe',10000,20000], ['main',110000,240000]]) {
    let clock = 0, scheduled;
    const h = harness({Date:{now:() => clock},setTimeout:(fn,ms) => {scheduled={fn,at:clock+ms};return 1;},clearTimeout:()=>{}});
    const controller = new AbortController();
    const timer = h.sb.providerDeadline(controller, task==='probe'?20000:120000, task);
    clock=initialProgress; timer.progress();
    if (deadline===240000) {
      clock=120000; scheduled.fn();
      clock=220000; timer.progress();
      clock=230000; scheduled.fn();
      assert.equal(controller.signal.aborted,false);
    }
    assert.equal(scheduled.at,deadline);
    clock=deadline; scheduled.fn();
    assert.equal(controller.signal.aborted,true);
    timer.clear();
  }
});

(async () => {
  let failed = 0;
  for (const { name, run } of cases) {
    try { await run(); console.log('PASS ' + name); }
    catch (e) { failed++; console.error('FAIL ' + name + '\n' + e.stack); }
  }
  console.log(`${cases.length - failed}/${cases.length} provider regressions passed`);
  if (failed) process.exitCode = 1;
})();
