'use strict';
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const source = fs.readFileSync(require.resolve('./storypacks/hogwarts-au/memory-store.js'), 'utf8');
const root = (narration = 'root') => ({id: randomUUID(), parentId: null, turn: 1, room: '', input: '', narration, cast: [], facts: [], lines: []});
const child = (parent, narration) => ({...root(narration), parentId: parent.id, turn: parent.turn + 1});
const ids = records => Array.from(records, r => r.id);
function tab(indexedDB) {
  const context = {indexedDB, setTimeout, clearTimeout};
  vm.runInNewContext(source, context);
  return context.PandoraHogwartsMemoryStore;
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}
// All tabs share a serialized transaction queue. Individual request success precedes
// commit. The gate and quota error exercise the gap where a write can still roll back.
function fixture() {
  let queue = Promise.resolve(), created = false;
  const state = {rows: new Map(), scans: 0, writes: 0, opens: 0};
  function transaction(name, mode, options) {
    assert.equal(name, 'records');
    const writing = mode === 'readwrite';
    if (writing) { assert.equal(options.durability, 'strict'); state.writes++; }
    const ops = [];
    const request = fn => {
      const event = {};
      ops.push(rows => { event.result = fn(rows); event.onsuccess?.(); });
      return event;
    };
    const store = {
      get: id => request(rows => structuredClone(rows.get(id))),
      getAll() { state.scans++; return request(rows => structuredClone(Array.from(rows.values()))); },
      add: record => request(rows => {
        if (rows.has(record.id)) throw new Error('Duplicate row');
        rows.set(record.id, structuredClone(record));
        return record.id;
      }),
    };
    let aborted = false;
    const tx = {objectStore: () => store, abort() { aborted = true; }};
    queue = queue.then(async () => {
      const rows = new Map(state.rows);
      try {
        for (let i = 0; i < ops.length && !aborted; i++) ops[i](rows);
        if (writing && state.gate) {
          const gate = state.gate;
          state.gate = null;
          gate.entered.resolve();
          await gate.release.promise;
        }
        if (writing && state.fail) { const error = state.fail; state.fail = null; throw error; }
      } catch (error) { tx.error = error; aborted = true; }
      if (aborted) { tx.onabort(); return; }
      if (writing) state.rows = rows;
      tx.oncomplete();
    });
    return tx;
  }
  state.open = (name, version) => {
    assert.equal(name, 'pandora_hogwarts_memory');
    assert.equal(version, 1);
    state.opens++;
    const event = {result: {transaction, close() {}, createObjectStore() { created = true; }}};
    queueMicrotask(() => {
      if (!created) event.onupgradeneeded();
      event.onsuccess();
    });
    return event;
  };
  return state;
}

test('put resolves only after commit and preserves immutable detached JSON', async () => {
  const db = fixture(), a = tab(db), entry = root();
  entry.metadata = {z: 3, words: ['약속']};
  const gate = db.gate = {entered: deferred(), release: deferred()};
  let resolved = false;
  const writing = a.put(entry).then(id => { resolved = true; return id; });
  entry.metadata.words[0] = '다른 원문';
  await gate.entered.promise;
  assert.equal(resolved, false);
  assert.equal(db.rows.size, 0);
  gate.release.resolve();
  assert.equal(await writing, entry.id);
  const [saved] = await a.branch(entry.id);
  assert.equal(saved.metadata.words[0], '약속');
  assert(Object.isFrozen(saved.metadata.words));
  assert.throws(() => { saved.metadata.z = 100; }, /read only|extensible/);
  assert.equal(db.scans, 0);
  await a.put({...entry, metadata: {words: ['약속'], z: 3}});
  await assert.rejects(a.put({...entry, narration: 'conflict'}), /Conflicting/);
  assert.equal((await tab(db).branch(entry.id))[0].metadata.words[0], '약속');
});

test('portable newest-first ancestry imports atomically and warm reads stay on their own branch', async () => {
  const db = fixture(), writer = tab(db), first = root(), separate = root('새 게임');
  const chain = [first];
  for (let i = 1; i <= 100; i++) chain.push(child(chain[i-1], String(i)));
  const head = chain.at(-1), fork = child(first, '다른 선택');
  await writer.putMany([fork, ...chain.slice().reverse(), separate]);
  assert.equal(db.writes, 1);
  const cold = tab(db);
  const [history, other] = await Promise.all([cold.branch(head.id), cold.branch(fork.id)]);
  assert.deepEqual(ids(history), chain.map(r => r.id).reverse());
  assert.deepEqual(ids(other), [fork.id, first.id]);
  const imported = tab(fixture());
  await imported.putMany(JSON.parse(JSON.stringify(history)));
  assert.deepEqual(ids(await imported.branch(head.id)), ids(history));
  history.length = 0;
  assert.equal((await cold.branch(head.id)).length, 101);
  assert.deepEqual(ids(await cold.branch(separate.id)), [separate.id]);
  assert.deepEqual(ids(await cold.branch(null)), []);
  assert.equal(db.scans, 1);
  const external = child(head, '다른 탭에서 저장');
  await writer.put(external);
  assert.equal((await cold.branch(external.id)).length, 102);
  assert.equal(db.scans, 2);
});

test('failed batch, missing parent and failed durable commit preserve the prior archive', async () => {
  const db = fixture(), a = tab(db), first = root(), extra = child(first, 'extra');
  await a.put(first);
  await assert.rejects(a.putMany([extra, {...first, narration: 'conflict'}]), /Conflicting/);
  await assert.rejects(a.putMany([extra, child(root(), 'orphan')]), /Missing/);
  await assert.rejects(a.putMany([extra, {...extra, narration: 'duplicate conflict'}]), /Conflicting/);
  const left = root(), right = child(left, 'cycle');
  left.parentId = right.id;
  await assert.rejects(a.putMany([left, right]), /Cycle/);
  await assert.rejects(a.put({...first, parentId: first.id}), /Cycle/);
  db.fail = new Error('quota exhausted after add');
  await assert.rejects(a.put(extra), /quota exhausted/);
  assert.deepEqual(Array.from(db.rows.keys()), [first.id]);
  await assert.rejects(a.branch(extra.id), /Incomplete/);
  assert.deepEqual(ids(await a.branch(first.id)), [first.id]);
});

test('concurrent tabs cannot replace an immutable ID', async () => {
  const db = fixture(), a = tab(db), b = tab(db), first = root();
  const outcomes = await Promise.allSettled([a.put(first), b.put({...first, narration: 'other'})]);
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(outcomes.find(r => r.status === 'rejected').reason.message, /Conflicting/);
  assert.equal((await a.branch(first.id))[0].narration, (await b.branch(first.id))[0].narration);
  assert.equal(db.rows.size, 1);
});

test('missing storage, invalid records and damaged ancestry fail explicitly', async () => {
  const missing = tab(undefined), first = root();
  assert.deepEqual(ids(await missing.branch(null)), []);
  await assert.rejects(missing.put(first), /unavailable/);
  await assert.rejects(missing.branch(first.id), /unavailable/);
  const db = fixture(), a = tab(db);
  await assert.rejects(a.put({...first, id: 'same-turn-number'}), /Invalid/);
  await assert.rejects(a.put({...first, parentId: undefined}), /JSON/);
  await assert.rejects(a.branch(undefined), /Invalid/);
  for (const bad of [{turn:-1}, {turn:0.5}, {room:false}, {narration:null}, {input:[]}, {cast:[{}]}, {facts:[false]},
      {lines:[null]}, {lines:[{speaker:{},char_id:null,text:'x'}]}, {lines:[{speaker:'x',char_id:7,text:'x'}]},
      {lines:[{speaker:'x',char_id:null,text:{}}]}]) {
    await assert.rejects(a.putMany([root(), {...first, ...bad}]), /contents/);
  }
  assert.equal(db.rows.size, 0);
  const linked = child(first, 'broken');
  db.rows.set(linked.id, linked);
  await assert.rejects(a.branch(linked.id), /Incomplete/);
  db.rows.set(first.id, {...first, parentId: linked.id});
  await assert.rejects(tab(db).branch(linked.id), /Cycle/);
});
