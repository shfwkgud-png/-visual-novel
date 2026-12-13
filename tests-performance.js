'use strict';
// Real settings/measurement functions, fake account metadata only. No network.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(require('node:path').join(__dirname, 'novel.html'), 'utf8');
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
function grab(name) {
  const start = source.search(new RegExp('\\n(?:async )?function ' + name + '\\('));
  assert(start >= 0, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
function harness() {
  const nodes = Object.fromEntries(['freeApiQuotaStatus', 'freeApiQuotaBtn', 'orKeyInput', 'aiPipelineSel', 'aiPerfPanel',
    'apiKeyInput','nimUrlInput','apiScreen', 'aiContextSel', 'aiPipelineHint', 'notifDoneChk', 'geminiSceneNote', 'geminiSceneNotePreview']
    .map(id => [id, { textContent: '', style: {}, value: '', disabled: false }]));
  nodes.orKeyInput.value = 'fixture-key-never-real'; nodes.aiPipelineSel.value = 'split';
  const storage = new Map(), calls = [], timers = new Map(); let clock = 10000;
  const sb = { JSON, Math, Number, String, Object, Array, Set, Map, Promise, AbortController,
    Date: class extends Date { static now() { return clock; } },
    document: { getElementById: id => nodes[id] || null },
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    GEMINI_SCENE_NOTE: 'fixture scene note',
    API_KEY:'', NIM_URL:'', FREE_TEST_PREVIOUS_PROVIDER:'gemini',previewAiSettings(){},
    FREE_TEST_MODE: true, PROVIDER: 'openrouter', OPENROUTER_KEY: '', STORY: { id: 'fixture' },
    AI_CONTEXT_MODE: 'balanced', setProvider: value => { sb.PROVIDER = value; },
    gameState: {}, turnCount: 1, showStatToast: message => sb.notices.push(message), notices: [],
    setTimeout: fn => { const id = timers.size + 1; timers.set(id, fn); return id; },
    clearTimeout: id => timers.delete(id),
    fetch: async (url, options) => { calls.push({ url, options }); return sb.response; },
    response: { ok: true, status: 200, json: async () => ({ data: { free_model_daily_requests: { used: 6, limit: 50, remaining: 44 } } }) }
  };
  sb.window = sb; vm.createContext(sb);
  vm.runInContext(['aiSettingsBusy', 'splitPipeOn', 'toggleSplitPipe', 'checkFreeApiQuota', 'renderFreeApiQuota',
    'geminiSceneNoteEnabled', 'setGeminiSceneNote', 'openSettings', 'closeSettings', 'renderAiPerformance', 'recordTurnPerformance', 'loadRelayTiming'].map(grab).join('\n'), sb);
  return { sb, nodes, storage, calls, timers, setClock: n => { clock = n; } };
}
function relayPanel(h) {
  const {sb} = h, trace = {route:'openrouter-relay'}, scope = {};
  sb._lastTurnLatency = trace;
  sb._relayTimingLookup = {id:'fixture-only', trace, scope, attempts:0, retryAt:0};
  sb.SYNC_URL = 'https://test.invalid'; sb.statusTab = 'situation';
  sb.statusPanel = {classList:{contains:() => sb.panelVisible}};
  sb.panelVisible = true; sb.renders = 0;
  sb.renderStatusPanel = () => { sb.renders++; };
  sb.turnWorkIsCurrent = candidate => candidate === scope;
  return trace;
}
test('RP setting is opt-in, reversible and never changes provider credentials or game slots', () => {
  const {sb, nodes, storage, calls} = harness();
  storage.set('vn_cfg', 'existing provider settings');
  storage.set('fixture_save', 'existing turn');
  sb.openSettings();
  const input = nodes.geminiSceneNote;
  assert.equal(input.checked, false);
  assert.equal(nodes.geminiSceneNotePreview.textContent, sb.GEMINI_SCENE_NOTE);
  input.checked = true; sb.setGeminiSceneNote(input);
  sb.openSettings(); assert.equal(input.checked, true);
  sb._mainRequest = {}; input.checked = false; sb.setGeminiSceneNote(input);
  assert.equal(input.checked, true);
  delete sb._mainRequest;
  input.checked = false; sb.setGeminiSceneNote(input);
  sb.openSettings(); assert.equal(input.checked, false);
  assert.deepEqual([...storage], [['vn_cfg','existing provider settings'], ['fixture_save','existing turn']]);
  assert.equal(calls.length, 0);
});
test('relay timings use one anonymous metadata read when the situation panel opens; the saved trace never contains the UUID', async () => {
  const h = harness(), {sb} = h, trace = relayPanel(h);
  assert.match(grab('callGemini'), /_relayTimingLookup = result\?\.relayId/);
  assert.match(grab('resetTurnAsyncWork'), /_relayTimingLookup = null/);
  assert.match(grab('renderStatusPanel'), /loadRelayTiming\(latency\)/);
  sb.panelVisible = false; await sb.loadRelayTiming(trace);
  sb.panelVisible = true; sb.statusTab = 'chars'; await sb.loadRelayTiming(trace);
  assert.equal(h.calls.length, 0);
  sb.statusTab = 'situation'; let done;
  sb.response = {ok:true, headers:{get:()=>'application/json; charset=utf-8'},
    json:() => new Promise(resolve => {done=resolve;})};
  const work = sb.loadRelayTiming(trace); await sb.loadRelayTiming(trace);
  done({firstByteMs:340,firstTextMs:550,endMs:5560}); await work;
  await sb.loadRelayTiming(trace);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url, 'https://test.invalid/gen?id=fixture-only&timing=1');
  assert.equal(h.calls[0].options.credentials, 'omit');
  assert.equal(h.calls[0].options.cache, 'no-store');
  assert.equal(sb._relayTimingLookup.timing.firstTextMs, 550);
  assert.equal(sb.renders, 1);
  assert.equal(JSON.stringify(trace), '{"route":"openrouter-relay"}');
});
test('missing metadata backs off, retries on an open situation panel and cannot replace another slot’s lookup', async () => {
  const h = harness(), {sb} = h, trace = relayPanel(h);
  sb.response = {ok:false,status:404};
  await sb.loadRelayTiming(trace); await sb.loadRelayTiming(trace);
  assert.equal(h.calls.length, 1);
  h.setClock(12500);
  sb.panelVisible = false;
  const tasks = [...h.timers.values()]; tasks.forEach(fn=>fn());
  assert.equal(h.calls.length, 1);
  sb.panelVisible = true; let finish;
  const body = new Promise(resolve => {finish=resolve;});
  sb.response = {ok:true,headers:{get:()=>'application/json'},json:() => body};
  const work = sb.loadRelayTiming(trace);
  const next = relayPanel(h); finish({firstByteMs:110,firstTextMs:250,endMs:800}); await work;
  assert.equal(h.calls.length, 2); assert.equal(sb.renders, 0);
  assert.equal(sb._relayTimingLookup.trace, next); assert.equal(sb._relayTimingLookup.timing, undefined);
});
test('an older relay transcript is discarded without parsing its contents or repeating the request', async () => {
  const h = harness(), {sb} = h, trace = relayPanel(h); let cancelled = false;
  sb.response = {ok:true,headers:{get:()=>'text/plain'},body:{cancel:async()=>{cancelled=true;}},
    json:()=>assert.fail('must not parse a parked answer as timing metadata')};
  await sb.loadRelayTiming(trace); await sb.loadRelayTiming(trace);
  assert.equal(cancelled,true); assert.equal(h.calls.length,1); assert.equal(sb.renders,0);
});
test('the page main script still parses after loading the independent validator', () => {
  const script = source.match(/<script>([\s\S]*?)<\/script>/);
  assert(script); new vm.Script(script[1]);
  assert.match(source,/src="pandora-consistency\.js\?v=369&build=[a-f0-9]{64}"/);
});
test('quota uses a single metadata GET, never chat completion or an API key URL', async () => {
  const h = harness(); await h.sb.checkFreeApiQuota();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url, 'https://openrouter.ai/api/v1/key');
  assert.equal(h.calls[0].options.method, 'GET');
  assert.equal(h.calls[0].options.body, undefined);
  assert(h.nodes.freeApiQuotaStatus.textContent.includes('44 / 50'));
  assert(h.nodes.freeApiQuotaStatus.textContent.includes('22턴'));
  assert(!h.nodes.freeApiQuotaStatus.textContent.includes('fixture-key'));
  assert.equal(h.sb._freeQuotaProbe, null); assert.equal(h.timers.size, 0);
});
test('quota estimate follows the selected one-call mode and accounts for zero remaining', async () => {
  const h = harness(); h.nodes.aiPipelineSel.value = 'integrated';
  await h.sb.checkFreeApiQuota(); assert(h.nodes.freeApiQuotaStatus.textContent.includes('44턴'));
  h.sb.response.json = async () => ({ data: { free_model_daily_requests: { used: 50, limit: 50, remaining: 0 } } });
  await h.sb.checkFreeApiQuota(); assert(h.nodes.freeApiQuotaStatus.textContent.includes('0 / 50'));
  assert(h.nodes.freeApiQuotaStatus.textContent.includes('0턴'));
});
test('cached 29-request quota recalculates on a pipeline change and settings reopen without querying again', async () => {
  const h = harness(), queriedAt = Date.UTC(2026, 10, 11, 7, 23, 9);
  h.sb.OPENROUTER_KEY = h.nodes.orKeyInput.value;
  h.setClock(queriedAt);
  h.sb.response.json = async () => ({ data: { free_model_daily_requests: { used: 21, limit: 50, remaining: 29 } } });
  h.sb.openSettings();
  await h.sb.checkFreeApiQuota();
  assert.match(h.nodes.freeApiQuotaStatus.textContent, /29 \/ 50회 남음/);
  assert.match(h.nodes.freeApiQuotaStatus.textContent, /최대 14턴/);
  const observedAt = h.nodes.freeApiQuotaStatus.textContent.split('\n')
    .find(line => /조회/.test(line) && /\d{1,2}:\d{2}/.test(line));
  assert(observedAt, 'the display must identify the original metadata lookup time');
  assert.equal(h.sb._freeQuotaResult.checkedAt, queriedAt);

  // Execute the select's real change handler, rather than calling the renderer
  // directly: a correct helper with missing UI wiring would still regress.
  const selectTag = source.match(/<select\b[^>]*\bid="aiPipelineSel"[^>]*>/);
  const change = selectTag && selectTag[0].match(/\bonchange="([^"]+)"/);
  assert(change, 'pipeline selection must refresh the cached quota estimate');
  h.setClock(queriedAt + 180000);
  h.nodes.aiPipelineSel.value = 'integrated';
  vm.runInContext(change[1], h.sb);
  assert.match(h.nodes.freeApiQuotaStatus.textContent, /최대 29턴/);
  assert(h.nodes.freeApiQuotaStatus.textContent.includes(observedAt));
  h.nodes.aiPipelineSel.value = 'split';
  vm.runInContext(change[1], h.sb);
  assert.match(h.nodes.freeApiQuotaStatus.textContent, /최대 14턴/);

  // Changing the persistent mode outside the modal leaves its old 14-turn
  // label behind. Reopening must re-read the mode and refresh that label.
  h.sb.closeSettings();
  h.sb.toggleSplitPipe();
  assert.equal(JSON.parse(h.storage.get('vn_cfg')).splitPipe, false);
  h.sb.openSettings();
  assert.equal(h.nodes.aiPipelineSel.value, 'integrated');
  assert.match(h.nodes.freeApiQuotaStatus.textContent, /29 \/ 50회 남음/);
  assert.match(h.nodes.freeApiQuotaStatus.textContent, /최대 29턴/);
  assert(h.nodes.freeApiQuotaStatus.textContent.includes(observedAt));
  assert.equal(h.sb._freeQuotaResult.checkedAt, queriedAt, 'rerendering is not a fresh account lookup');
  assert.equal(h.calls.length, 1, 'mode changes and reopening must not consume another metadata request');
  assert.equal(h.calls[0].options.method, 'GET');
});
test('missing metadata is unknown, never an invented 50 request balance', async () => {
  const h = harness(); h.sb.response.json = async () => ({ data: { is_free_tier: true } });
  await h.sb.checkFreeApiQuota();
  assert(h.nodes.freeApiQuotaStatus.textContent.includes('제공하지 않았'));
  assert(!h.nodes.freeApiQuotaStatus.textContent.includes('50'));
  assert.equal(h.sb._freeQuotaResult, null);
});
test('malformed or contradictory quota counters cannot become a displayed balance', async () => {
  for (const q of [{ used: 1, limit: 50, remaining: 51 }, { used: -1, limit: 50, remaining: 50 }, { used: 2, limit: '50', remaining: 48 }]) {
    const h = harness(); h.sb.response.json = async () => ({ data: { free_model_daily_requests: q } });
    await h.sb.checkFreeApiQuota(); assert.equal(h.sb._freeQuotaResult, null);
  }
});
test('429 and transport failure do not retry or leak provider error bodies', async () => {
  const h = harness(); h.sb.response = { ok: false, status: 429, json: async () => { throw new Error('must not parse body'); } };
  await h.sb.checkFreeApiQuota(); assert.equal(h.calls.length, 1);
  assert(h.nodes.freeApiQuotaStatus.textContent.includes('HTTP 429'));
  h.sb.fetch = async () => { throw new Error('fixture-key-never-render'); };
  await h.sb.checkFreeApiQuota(); assert.equal(h.timers.size, 0);
  assert.equal(h.nodes.freeApiQuotaBtn.disabled, false);
  assert(!h.nodes.freeApiQuotaStatus.textContent.includes('fixture-key'));
});
test('quota request is blocked without key, in nonfree mode, and during owned work', async () => {
  for (const change of [h => h.nodes.orKeyInput.value = '', h => h.sb.FREE_TEST_MODE = false, h => h.sb._mainRequest = {}]) {
    const h = harness(); change(h); await h.sb.checkFreeApiQuota(); assert.equal(h.calls.length, 0);
  }
});
test('pipeline changes are blocked until main, state, summary, and quota jobs settle', () => {
  for (const job of ['_mainRequest', '_splitExtractPending', '_summaryPending', '_freeQuotaProbe']) {
    const h = harness(); h.sb[job] = {}; h.sb.toggleSplitPipe(); assert.equal(h.storage.size, 0);
  }
});
test('pipeline toggle preserves unrelated settings and idol stays integrated', () => {
  const h = harness(); h.storage.set('vn_cfg', JSON.stringify({ splitPipe: true, untouched: 5 }));
  h.sb.toggleSplitPipe(); assert.deepEqual(JSON.parse(h.storage.get('vn_cfg')), { splitPipe: false, untouched: 5 });
  assert.equal(h.sb.splitPipeOn(), false);
  h.sb.STORY.id = 'idol'; h.sb.toggleSplitPipe(); assert.equal(h.sb.splitPipeOn(), false);
});
test('first display, main completion and ready time remain distinct in the report', () => {
  const h = harness(); h.sb.gameState._turnStats = { turn: 1, startedAt: 1000, pipeline: 'split', model: 'fixture/model:free', visible: 2, elapsed: 5, extract: 4 };
  h.sb.recordTurnPerformance();
  const text = h.nodes.aiPerfPanel.textContent;
  assert(text.includes('첫 표시 2.0초')); assert(text.includes('본문 완료 5.0초')); assert(text.includes('상태까지 완료 9.0초'));
  assert.equal(h.sb._pandoraTurnPerf.length, 1);
  h.setClock(12000); h.sb.recordTurnPerformance(); assert.equal(h.sb._pandoraTurnPerf.length, 1);
  assert(!Object.keys(h.sb._pandoraTurnPerf[0]).some(k => /key|prompt$|text|dialogue/i.test(k)));
});
test('failed, pending and stale turns cannot enter completed latency averages', () => {
  const h = harness(); h.sb.gameState._turnStats = { turn: 1, startedAt: 1000, extractFailed: true };
  h.sb.recordTurnPerformance(); assert.equal(h.sb._pandoraTurnPerf, undefined);
  h.sb.gameState._turnStats = { turn: 2, startedAt: 1000 };
  h.sb.recordTurnPerformance(); assert.equal(h.sb._pandoraTurnPerf, undefined);
  h.sb.renderAiPerformance(); assert(h.nodes.aiPerfPanel.textContent.includes('아직 없습니다'));
});
test('latency samples are bounded and do not merge different modes', () => {
  const h = harness();
  for (let n = 1; n <= 40; n++) {
    h.sb.turnCount = n; h.setClock(n * 10000);
    h.sb.gameState._turnStats = { turn: n, startedAt: n * 10000 - 5000, sampleId: 'fixture-' + n,
      pipeline: n % 2 ? 'split' : 'integrated', model: 'fixture/model:free', visible: 1, elapsed: 3 };
    h.sb.recordTurnPerformance();
  }
  assert.equal(h.sb._pandoraTurnPerf.length, 30);
  assert(h.nodes.aiPerfPanel.textContent.includes('본문 먼저 읽기'));
  assert(h.nodes.aiPerfPanel.textContent.includes('요청 절약'));
});
(async () => {
  let passed = 0;
  for (const { name, fn } of tests) {
    try { await fn(); passed++; console.log('PASS ' + name); }
    catch (error) { console.error('FAIL ' + name + '\n' + error.stack); process.exitCode = 1; }
  }
  console.log(`${passed}/${tests.length} performance/settings tests passed`);
})();
