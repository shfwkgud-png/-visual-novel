'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const memory = require('./storypacks/hogwarts-au/memory.js');
const novel = fs.readFileSync(require.resolve('./novel.html'), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));
const functions = ['prepareHogwartsMemory', 'olderHogwartsLog', 'archivedHistoryBoundary', 'hogwartsPromptMemory', 'buildMessages',
  'isSoftRefusal', 'providerHistoryContent', 'recentWindowCount', 'trimHistory', 'summarizeIfNeeded', 'turnWorkScope', 'turnWorkIsCurrent',
  'rememberTurnBefore', 'assistantTurnCheckpoint', 'rollbackAssistantTurn', 'resetTurnAsyncWork'];
function grab(name) {
  const start = new RegExp('\\n(?:async )?function ' + name + '\\(').exec(novel);
  assert.ok(start, name);
  return novel.slice(start.index, novel.indexOf('\n}', start.index) + 2);
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}
// Storage completion, rejection and slot switches are injectable. Message building,
// turn boundaries, rollback, evidence selection and trimming use the production functions.
function storage() {
  const records = new Map(), calls = [];
  return {
    calls,
    async branch(head) {
      calls.push({action: 'branch', head});
      const branch = [];
      while (head) {
        const row = records.get(head);
        if (!row) throw new Error('missing archive');
        branch.push(row); head = row.parentId;
      }
      return branch;
    },
    async putMany(batch) {
      calls.push({action: 'putMany', turns: batch.map(r => r.turn)});
      if (this.gate) { const gate = this.gate; this.gate = null; gate.entered.resolve(); await gate.release.promise; }
      if (this.fail) throw new Error('QuotaExceededError');
      for (const record of batch) records.set(record.id, record);
    },
  };
}
function start(store = storage(), saved) {
  const calls = [], toasts = [];
  const page = {PandoraHogwartsMemory: memory, PandoraHogwartsMemoryStore: store, STORY:{id:'hogwarts'},
    gameState:{}, gameHistory:[], turnCount:0, histDropped:0, summaryIndex:0, storySummary:'', PRIMING_SHOTS:[],
    SUMMARY_KEEP:16, SUMMARY_INTERVAL:8, CONTEXT_RECENT:10, RECENT_CHARS_CAP:120000, AI_CONTEXT_MODE:'balanced',
    PROVIDER:'openrouter', modelCtxTokens:() => 128000, sendBtn:{}, updateStatusUI() {},
    showStatToast:msg => toasts.push(msg), callLlmTask:async (...args) => { calls.push(args); return {error:true}; },
    ...clone(saved || {})};
  page.window = page;
  vm.createContext(page);
  const heads = novel.match(/^const verifiedMemoryHeads\s*=.+;/m);
  assert.ok(heads);
  vm.runInContext([heads[0], ...functions.map(grab)].join('\n'), page);
  return {page, calls, toasts, store};
}
function save(p) {
  return clone({gameState:p.gameState, gameHistory:p.gameHistory, turnCount:p.turnCount, histDropped:p.histDropped,
    summaryIndex:p.summaryIndex, storySummary:p.storySummary});
}
function answer(p, words, receipt, room = 'library') {
  const entry = {role:'assistant', content:JSON.stringify({background:room, narration:'창가의 소리',
    dialogue:[{speaker:'헤르미온느',char_id:'hermione',text:words,pose:'upper'}], choices:['다음 과제']}),
    _turnBefore:p.rememberTurnBefore()};
  if (receipt) entry._stateExtract = {turn:p.turnCount+1,status:receipt};
  p.gameHistory.push(entry); p.turnCount++;
  return entry;
}
function turn(p, words, receipt) {
  p.gameHistory.push({role:'user', content:'기록 '+(p.turnCount+1)});
  return answer(p, words, receipt);
}
const cast = ['hermione'];
const recall = '그때 약속한 책갈피의 문양을 다시 알려줘';
const oldWords = '우리의 약속을 기억해. 그 책갈피에는 은빛 초승달이 새겨져 있어.';
function text(p, context) { return JSON.stringify(p.buildMessages(context?.keep)); }

function legacyLog() {
  return [
    {isPlayer:true, text:'약속을 다시 말해 줄래?',bgFile:'library'},
    {speaker:'헤르미온느',char_id:'hermione',text:oldWords},
    {speaker:'헤르미온느',char_id:'hermione',text:'재생 확정 전 텍스트',pending:true},
    {isPlayer:true,text:'다음 수업 안내',bgFile:'classroom'},
    {speaker:'헤르미온느',char_id:'hermione',text:'저 책상에서 만나.'},
  ];
}
test('a uniquely aligned old display log restores earlier words and the missing player input once', async () => {
  for (const missingInput of [false, true]) {
    const {page:p, store} = start();
    p.histDropped = 22; p.turnCount = 11; p.dialogueLog = legacyLog();
    if (!missingInput) p.gameHistory.push({role:'user',content:'다음 수업 안내\n\n[위치 정보]',_memoryInput:'다음 수업 안내'});
    const anchor = answer(p, '저 책상에서 만나.');
    const records = await p.prepareHogwartsMemory();
    assert.deepEqual(Array.from(records, row => row.turn), [12,11]);
    assert.equal(records[0].id, anchor._memoryId);
    assert.equal(records[0].input, '다음 수업 안내');
    assert.equal(records[1].input, '약속을 다시 말해 줄래?');
    assert.equal(records[1].room, 'library');
    assert.deepEqual(clone(records[1].lines), [{speaker:'헤르미온느',char_id:'hermione',text:oldWords}]);
    assert.match(p.hogwartsPromptMemory(records, recall, cast, 'library').excerpt, /은빛 초승달/);
    assert.doesNotMatch(JSON.stringify(records), /재생 확정 전 텍스트/);
    assert.equal((await p.prepareHogwartsMemory()).length, 2);
    assert.equal(store.calls.filter(event => event.action === 'putMany').length, 1);
  }
});

test('repeated greeting or unmatched player input never imports ambiguous display history', async () => {
  for (const duplicated of [false, true]) {
    const {page:p} = start(); p.histDropped = 9; p.turnCount = 9;
    p.dialogueLog = legacyLog();
    if (duplicated) p.dialogueLog.push(...p.dialogueLog.slice(-2));
    p.gameHistory.push({role:'user',content:duplicated ? '다음 수업 안내' : '다른 슬롯의 질문'});
    answer(p, '저 책상에서 만나.');
    const archived = await p.prepareHogwartsMemory();
    assert.equal(archived.length, 1);
    assert.equal(archived[0].parentId, null);
    assert.doesNotMatch(JSON.stringify(archived), /은빛 초승달/);
  }
});

test('legacy display migration waits until the first matching raw response can anchor its head', async () => {
  const {page:p} = start(); p.histDropped = 8; p.turnCount = 7;
  p.dialogueLog = legacyLog();
  p.gameHistory.push({role:'user',content:'다음 수업 안내'});
  const waiting = answer(p, '저 책상에서 만나.', 'pending');
  await p.prepareHogwartsMemory();
  assert.equal(p.gameState._memoryHead, undefined);
  assert.equal(waiting._memoryId, undefined);
  waiting._stateExtract.status = 'applied';
  const complete = await p.prepareHogwartsMemory();
  assert.equal(complete.length, 2);
  assert.equal(waiting._memoryId, complete[0].id);
  assert.equal(complete[0].parentId, complete[1].id);
});

test('old failed narration stays in the archive while recall keeps player and character evidence', () => {
  const {page:p} = start();
  const reply = '해당 요청은 생성할 수 없습니다. 다른 이야기로 진행하시겠습니까?';
  const records = [
    { id:'b', turn:2, room:'library', input:'빨간 인장을 건넸다.', narration:reply, lines:[] },
    { id:'a', turn:1, room:'library', input:'', lines:[{speaker:'사서', text:'빨간 인장은 서랍에 있습니다.'}] },
  ];
  const query = '내가 빨간 인장과 해당 요청을 기억하고 싶어.';
  const before = memory.select(records, {input:query,room:'library',perspective:'player'}, 2200);
  assert.ok(before.includes(reply));
  const {excerpt} = p.hogwartsPromptMemory(records, query, [], 'library');
  assert.ok(!excerpt.includes(reply));
  assert.ok(excerpt.includes(records[0].input));
  assert.ok(excerpt.includes(records[1].lines[0].text));
  assert.equal(records[0].narration, reply);
});

test('legacy raw turns and existing summary reach paid Hogwarts prompts with seven recent messages and bounded recall', async () => {
  const {page:p, calls, store} = start();
  p.storySummary = '구버전에서 남은 더 오래된 요약'; p.turnCount = 30;
  p.gameHistory.push({role:'user', content:'시스템 덧말이 붙은 입력', _memoryInput:'내 원래 질문'});
  const first = answer(p, oldWords);
  for (let i = 2; i <= 40; i++) turn(p, '고유장면'+i+' 오늘은 수업에 갔어. '.repeat(40));
  p.gameHistory.push({role:'user',content:recall});
  const records = await p.prepareHogwartsMemory();
  assert.equal(records.length, 40);
  assert.equal(records.at(-1).turn, 31);
  assert.equal(records.at(-1).input, '내 원래 질문');
  assert.equal(records.at(-1).lines[0].text, oldWords);
  assert.equal(records.at(-1).id, first._memoryId);
  assert.equal(records[0].id, p.gameState._memoryHead);
  assert.equal(p.archivedHistoryBoundary(), 80);
  assert.deepEqual(Array.from(store.calls[1].turns), Array.from({length:40}, (_,i) => i+31));
  const context = p.hogwartsPromptMemory(records, recall, cast, 'library');
  assert.equal(context.keep, 7);
  const sent = p.buildMessages(context.keep);
  assert.equal(sent.length, 7);
  assert.match(sent[0].content, /오래된 요약/);
  assert.match(sent[0].content, /기록 68$/);
  assert.equal(sent.at(-1).content, recall);
  assert.match(context.excerpt, /31턴 헤르미온느 발화.*은빛 초승달/);
  assert.ok(context.excerpt.length <= 2200);
  assert.doesNotMatch(text(p, context), /고유장면37|은빛 초승달|_memoryId|_turnBefore/);
  assert.match(text(p, context), /고유장면38/);
  await p.summarizeIfNeeded();
  assert.equal(calls.length, 0, 'paid provider must receive zero summary requests');
  await p.prepareHogwartsMemory();
  assert.equal(store.calls.filter(call => call.action === 'putMany').length, 1);
  p.AI_CONTEXT_MODE = 'full';
  assert.equal(p.hogwartsPromptMemory(records, recall, cast, 'library'), null);
});

test('the actual prompt links an old plan to a completed exchange inside the recent message window',async()=>{
  const {page:p,store}=start();
  turn(p,'내일 정오에 서고에 있던 봉인 서류를 부엉이로 보내자.');
  for(let i=0;i<5;i++)turn(p,'공용실에서 인사만 했어.');
  p.gameHistory.push({role:'user',content:'그거 이미 어제 보냈잖아.'});
  answer(p,'맞아. 어제 부엉이로 보냈어.','applied','corridor');
  const query='서고의 봉인 서류 약속이 뭐였지?';
  p.gameHistory.push({role:'user',content:query});
  await p.prepareHogwartsMemory();
  const reloaded=start(store,save(p)).page;
  const records=await reloaded.prepareHogwartsMemory();
  const recalled=reloaded.hogwartsPromptMemory(records,query,cast,'library');
  assert.match(text(reloaded,recalled),/어제 부엉이로 보냈어/);
  assert.doesNotMatch(text(reloaded,recalled),/내일 정오/);
  assert.match(recalled.excerpt,/이행 확인.*어제 부엉이로 보냈어.*이행된 당시 계획/);
});

test('cold restart verifies saved head, regeneration and slot restoration retain distinct timelines', async () => {
  const store = storage(), original = start(store).page;
  turn(original, oldWords);
  await original.prepareHogwartsMemory();
  const slot = save(original), shared = slot.gameState._memoryHead;
  const p = start(store, slot).page;
  assert.equal(p.archivedHistoryBoundary(), 0);
  await p.prepareHogwartsMemory();
  assert.equal(p.archivedHistoryBoundary(), 2);
  turn(p, '오직 첫 번째 분기에 보라색 종이가 있다.');
  await p.prepareHogwartsMemory();
  const retired = p.gameState._memoryHead;
  p.resetTurnAsyncWork();
  assert.equal(p.rollbackAssistantTurn(p.gameHistory.pop()), true);
  p.turnCount--;
  assert.equal(p.gameState._memoryHead, shared);
  answer(p, '다시 생성한 분기에는 붉은 종이가 있다.');
  const regen = await p.prepareHogwartsMemory();
  assert.equal(regen.length, 2);
  assert.equal(regen[0].parentId, shared);
  assert.notEqual(regen[0].id, retired);
  assert.doesNotMatch(JSON.stringify(regen), /보라색/);
  assert.match(JSON.stringify(await store.branch(retired)), /보라색/);
  const restored = start(store, slot).page;
  assert.equal((await restored.prepareHogwartsMemory()).length, 1);
  const fresh = start(store).page;
  turn(fresh, '별도 게임');
  const clean = await fresh.prepareHogwartsMemory();
  assert.equal(clean.length, 1); assert.equal(clean[0].parentId, null);
});

test('storage failure protects unarchived originals, paid summary stays idle and a retry recovers', async () => {
  const {page:p, store, toasts, calls} = start();
  for (let n = 0; n < 32; n++) turn(p, '보호할 기록 '+n);
  store.fail = true;
  assert.equal(await p.prepareHogwartsMemory(), null);
  await p.prepareHogwartsMemory();
  assert.equal(toasts.length, 1);
  assert.equal(p.gameState._memoryHead, undefined);
  assert.ok(p.gameHistory.every(row => !row._memoryId));
  assert.equal(p.archivedHistoryBoundary(), 0);
  assert.equal(p.trimHistory(7), 0);
  const context = p.hogwartsPromptMemory(null, recall, cast, 'library');
  assert.equal(context, null);
  assert.equal(p.buildMessages(context?.keep).length, 64);
  assert.match(text(p, context), /보호할 기록 0/);
  await p.summarizeIfNeeded(); assert.equal(calls.length, 0);
  store.fail = false;
  const records = await p.prepareHogwartsMemory();
  assert.equal(records.length, 32);
  assert.equal(p.gameState._memoryError, undefined);
  assert.equal(p.trimHistory(7), 57);
  assert.equal((await p.prepareHogwartsMemory()).length, 32);
  const broken = start(storage(), save(p)).page;
  assert.equal(await broken.prepareHogwartsMemory(), null, 'restored head must be usable in this database');
  assert.equal(broken.trimHistory(1), 0);
});

test('a pending receipt holds every later scene until it commits, including across save trimming', async () => {
  const {page:p} = start();
  turn(p, '첫 승인');
  const pending = turn(p, '완료 전 기록', 'pending');
  for (let n = 0; n < 9; n++) turn(p, '뒤의 기록 '+n);
  const partial = await p.prepareHogwartsMemory();
  assert.equal(partial.length, 1);
  assert.ok(!pending._memoryId);
  const context = p.hogwartsPromptMemory(partial, recall, cast, 'library');
  assert.match(text(p, context), /완료 전 기록/);
  assert.match(text(p, context), /뒤의 기록 8/);
  p.trimHistory(7);
  assert.ok(p.gameHistory.includes(pending));
  pending._stateExtract.status = 'applied';
  const complete = await p.prepareHogwartsMemory();
  assert.ok(complete, 'verified archive boundary must remain usable after trimming');
  assert.equal(complete.length, 11);
  assert.ok(pending._memoryId);
  assert.equal(complete.at(-1).id, partial[0].id);
});

test('an outstanding store commit cannot change a different active save or a replaced turn', async () => {
  for (const switchSlot of [true, false]) {
    const {page:p, store} = start();
    const old = turn(p, '떠난 분기');
    const gate = store.gate = {entered:deferred(), release:deferred()};
    const pending = p.prepareHogwartsMemory();
    await gate.entered.promise;
    if (switchSlot) { p.resetTurnAsyncWork(); p.gameState = {}; }
    p.gameHistory = []; p.turnCount = 0;
    turn(p, '활성 분기');
    gate.release.resolve();
    assert.equal(await pending, null);
    assert.equal(old._memoryId, undefined);
    assert.equal(p.gameState._memoryHead, undefined);
    const live = await p.prepareHogwartsMemory();
    assert.equal(live.length, 1); assert.equal(live[0].parentId, null);
    assert.doesNotMatch(JSON.stringify(live), /떠난 분기/);
  }
});
