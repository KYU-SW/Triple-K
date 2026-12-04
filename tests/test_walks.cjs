const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
globalThis.CustomEvent ??= class { constructor(type, options) { this.type = type; this.detail = options.detail; } };

(async () => {
  const source = fs.readFileSync(path.join(__dirname, '../static/walks.js'), 'utf8');
  const {connectWalks} = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const records = new Map();
  const listeners = new Map();
  const snapshot = ref => ({
    exists: () => records.has(ref),
    data: () => structuredClone(records.get(ref)),
    metadata: {fromCache:false, hasPendingWrites:false},
  });
  let queue = Promise.resolve();
  const sdk = {
    doc: (_, ...parts) => parts.join('/'),
    onSnapshot(ref, _, callback) {
      const callbacks = listeners.get(ref) ?? new Set();
      callbacks.add(callback);
      listeners.set(ref, callbacks);
      queueMicrotask(() => callback(snapshot(ref)));
      return () => callbacks.delete(callback);
    },
    runTransaction(_, body) {
      const execute = async () => {
        const writes = new Map();
        await body({
          get: async ref => snapshot(ref),
          set: (ref, data) => writes.set(ref, structuredClone(data)),
        });
        for (const [ref, data] of writes) records.set(ref, data);
        for (const ref of writes.keys()) for (const listener of listeners.get(ref) ?? []) listener(snapshot(ref));
      };
      const result = queue.then(execute);
      queue = result.catch(() => {});
      return result;
    },
  };
  function client(uid) {
    const result = {states:[]};
    const events = {
      crypto:{randomUUID},
      dispatchEvent(event) {
        if (event.type === 'first-step:walk-connection') result.controller = event.detail;
        else result.states.push(event.detail);
      },
    };
    result.stop = connectWalks(sdk, {}, {uid}, events);
    result.data = () => result.states.filter(state => state.data).at(-1).data;
    return result;
  }
  const pc = client('same-user');
  const phone = client('same-user');
  const other = client('other-user');
  await Promise.resolve();
  await Promise.all([
    pc.controller.change('보고서', 1, 'pc-1'),
    phone.controller.change('보고서', 1, 'phone-1'),
  ]);
  assert.equal(pc.data().tasks['보고서'], 2);
  assert.deepEqual(phone.data(), pc.data());
  assert.deepEqual(other.data().tasks, {});
  await phone.controller.change('보고서', 1, 'phone-1');
  assert.equal(pc.data().tasks['보고서'], 2);
  await pc.controller.change('보고서', -1, 'pc-undo');
  assert.equal(phone.data().tasks['보고서'], 1);
  const old = {previous:2, tasks:new Map([['이전 과제', 3]])};
  await pc.controller.importHistory(old, 'device-pc');
  await pc.controller.importHistory(old, 'device-pc');
  assert.equal(phone.data().previous, 2);
  assert.equal(phone.data().tasks['이전 과제'], 3);
  await phone.controller.clear();
  assert.deepEqual(pc.data().tasks, {});
  assert.equal(pc.data().previous, 0);
  await pc.controller.importHistory(old, 'device-pc');
  assert.equal(phone.data().previous, 0);
  pc.stop();
  await assert.rejects(pc.controller.change('로그아웃 뒤', 1, 'old-account'));
  await phone.controller.change('__proto__', 1, 'special-title');
  assert.equal(phone.data().tasks['__proto__'], 1);
  console.log('PASS: two clients, concurrent increments, retry deduplication, cancellation, one-time migration, shared deletion, account isolation, unsubscribe');
})().catch(error => { console.error(error); process.exitCode = 1; });
