/* Immutable turn archives. A save owns only the ancestry of its explicit head. */
(function (root) {
  'use strict';
  const database = 'pandora_hogwarts_memory', storeName = 'records';
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const validId = id => typeof id === 'string' && uuid.test(id);
  let connection = null;

  function checkRecord(record) {
    if (!record || !validId(record.id) || !(record.parentId === null || validId(record.parentId)))
      throw new Error('Invalid Hogwarts memory ID or parent');
    const isText = value => typeof value === 'string';
    const texts = values => Array.isArray(values) && values.every(isText);
    if (!Number.isSafeInteger(record.turn) || record.turn < 0 || !isText(record.input) ||
        !isText(record.room) || !isText(record.narration) || !texts(record.cast) || !texts(record.facts) ||
        !Array.isArray(record.lines) || !record.lines.every(line => line && isText(line.speaker) &&
          (line.char_id === null || isText(line.char_id)) && isText(line.text)))
      throw new Error('Invalid Hogwarts memory record contents');
  }
  function canonical(value) {
    return JSON.stringify(value, (_, item) => {
      if (item === null || typeof item === 'boolean' || typeof item === 'string' || Number.isFinite(item) || Array.isArray(item)) return item;
      if (Object.prototype.toString.call(item) !== '[object Object]') throw new Error('Hogwarts memory must contain JSON data');
      return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
    });
  }
  function freeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.freeze(value);
      Object.values(value).forEach(freeze);
    }
    return value;
  }
  function connect() {
    if (connection) return connection;
    const pending = new Promise((resolve, reject) => {
      if (!root.indexedDB) throw new Error('IndexedDB is unavailable for Hogwarts memory');
      const request = root.indexedDB.open(database, 1);
      let abandoned = false;
      const fail = error => { abandoned = true; clearTimeout(timer); reject(error); };
      const timer = setTimeout(() => fail(new Error('Hogwarts memory database open timed out')), 8000);
      request.onblocked = () => fail(new Error('Hogwarts memory database open is blocked'));
      request.onerror = () => fail(request.error || new Error('Hogwarts memory database could not open'));
      request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id' });
      request.onsuccess = () => {
        clearTimeout(timer);
        const db = request.result;
        if (abandoned) { db.close(); return; }
        const reset = () => { if (connection === pending) connection = null; };
        db.onversionchange = () => { reset(); db.close(); };
        db.onclose = reset;
        resolve({ db, records: new Map(), loading: null });
      };
    }).catch(error => { if (connection === pending) connection = null; throw error; });
    return connection = pending;
  }
  function checkCycles(batch) {
    const checked = new Set();
    for (const id of batch.keys()) {
      const path = new Set();
      let at = id;
      while (batch.has(at) && !checked.has(at)) {
        if (path.has(at)) throw new Error('Cycle in Hogwarts memory ancestry');
        path.add(at);
        at = batch.get(at).parentId;
      }
      for (const visited of path) checked.add(visited);
    }
  }
  async function putMany(records) {
    if (!Array.isArray(records)) throw new TypeError('Expected an array of Hogwarts memory records');
    const batch = new Map();
    for (const input of records) {
      const json = canonical(input), record = JSON.parse(json);
      checkRecord(record);
      if (batch.has(record.id) && canonical(batch.get(record.id)) !== json) throw new Error('Conflicting Hogwarts memory ID');
      batch.set(record.id, freeze(record));
    }
    if (!batch.size) return;
    checkCycles(batch);
    const session = await connect();
    await new Promise((resolve, reject) => {
      const tx = session.db.transaction(storeName, 'readwrite', { durability: 'strict' });
      const store = tx.objectStore(storeName), existing = new Map(), reads = new Set(batch.keys());
      for (const record of batch.values()) if (record.parentId !== null) reads.add(record.parentId);
      let remaining = reads.size, failure;
      tx.onabort = () => reject(failure || tx.error || new Error('Hogwarts memory write aborted'));
      tx.oncomplete = () => {
        for (const [id, record] of batch) session.records.set(id, record);
        resolve();
      };
      // Check and add inside one read-write transaction, including writes from other tabs.
      for (const id of reads) {
        const read = store.get(id);
        read.onsuccess = () => {
          if (read.result !== undefined) existing.set(id, read.result);
          if (--remaining) return;
          try {
            for (const [key, record] of batch) {
              if (record.parentId !== null && !batch.has(record.parentId) && !existing.has(record.parentId))
                throw new Error('Missing Hogwarts memory parent');
              if (!existing.has(key)) store.add(record);
              else if (canonical(existing.get(key)) !== canonical(record)) throw new Error('Conflicting Hogwarts memory ID');
            }
          } catch (error) { failure = error; tx.abort(); }
        };
      }
    });
  }
  async function put(record) {
    const id = record?.id;
    await putMany([record]);
    return id;
  }
  function refresh(session) {
    if (!session.loading) session.loading = new Promise((resolve, reject) => {
      const tx = session.db.transaction(storeName, 'readonly');
      const read = tx.objectStore(storeName).getAll();
      tx.onabort = () => reject(tx.error || new Error('Hogwarts memory read aborted'));
      tx.oncomplete = () => {
        // Merge so a concurrent commit cannot disappear behind an older read snapshot.
        try {
          for (const record of read.result) if (!session.records.has(record.id)) session.records.set(record.id, freeze(record));
          resolve();
        } catch (error) { reject(error); }
      };
    }).finally(() => { session.loading = null; });
    return session.loading;
  }
  function chain(records, headId) {
    const result = [], seen = new Set();
    let at = headId;
    while (at !== null) {
      if (seen.has(at)) throw new Error('Cycle in Hogwarts memory ancestry');
      const record = records.get(at);
      if (!record) return null;
      checkRecord(record);
      seen.add(at);
      result.push(record);
      at = record.parentId;
    }
    return result;
  }
  async function branch(headId) {
    if (headId === null) return [];
    if (!validId(headId)) throw new Error('Invalid Hogwarts memory head');
    const session = await connect();
    const cached = chain(session.records, headId);
    if (cached) return cached;
    const inFlight = session.loading;
    await refresh(session);
    let records = chain(session.records, headId);
    if (!records && inFlight) { // The shared snapshot may predate a commit from another tab.
      await refresh(session);
      records = chain(session.records, headId);
    }
    if (!records) throw new Error('Incomplete Hogwarts memory ancestry');
    return records;
  }
  root.PandoraHogwartsMemoryStore = Object.freeze({ put, putMany, branch });
  if (typeof module !== 'undefined' && module.exports) module.exports = root.PandoraHogwartsMemoryStore;
})(globalThis);
