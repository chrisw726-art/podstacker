const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-typescript.cjs");
const flush = () => new Promise(setImmediate);

function visibility(initial = true) {
  let foreground = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => foreground,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    set(value) { foreground = value; listeners.forEach(listener => listener()); },
    get size() { return listeners.size; },
  };
}

function fakeClock(t) {
  const timers = new Map();
  const originalSet = global.setInterval, originalClear = global.clearInterval;
  let nextId = 0;
  global.setInterval = (run, delay) => { const id = ++nextId; timers.set(id, { run, delay }); return id; };
  global.clearInterval = id => timers.delete(id);
  t.after(() => { global.setInterval = originalSet; global.clearInterval = originalClear; });
  return { timers, tick() { for (const { run } of [...timers.values()]) run(); } };
}

function fixture(t, initial = true) {
  const clock = fakeClock(t), visible = visibility(initial);
  const api = load("src/lib/foregroundPolling.ts", { "./appVisibility": { appVisibility: visible } });
  return { clock, visible, ...api };
}

test("foreground polling owns one timer, stops immediately hidden, and refreshes once on resume", async t => {
  const { clock, visible, startForegroundPolling } = fixture(t);
  const applied = [];
  let reads = 0;
  const stop = startForegroundPolling({ read: () => ++reads, apply: value => applied.push(value), intervalMs: 1000 });
  try {
    await flush();
    assert.deepEqual(applied, [1]);
    assert.equal(clock.timers.size, 1);
    assert.equal([...clock.timers.values()][0].delay, 1000);
    clock.tick(); await flush();
    assert.deepEqual(applied, [1, 2]);
    visible.set(false);
    assert.equal(clock.timers.size, 0);
    clock.tick(); await flush();
    assert.equal(reads, 2);
    visible.set(true); visible.set(true);
    await flush();
    assert.equal(clock.timers.size, 1);
    assert.equal(reads, 3);
    assert.deepEqual(applied, [1, 2, 3]);
  } finally { stop(); }
  assert.equal(clock.timers.size, 0);
  assert.equal(visible.size, 0);
});

test("a slow read never overlaps and a hide/resume epoch discards its delayed rejection", async t => {
  const { clock, visible, startForegroundPolling } = fixture(t);
  const applied = [], errors = [];
  let reads = 0, rejectOld;
  const stop = startForegroundPolling({
    read: () => ++reads === 1 ? new Promise((_resolve, reject) => { rejectOld = reject; }) : reads,
    apply: value => applied.push(value), onError: error => errors.push(error), intervalMs: 1000,
  });
  try {
    for (let i = 0; i < 20; i++) clock.tick();
    for (let i = 0; i < 5; i++) { visible.set(false); visible.set(true); }
    assert.equal(reads, 1);
    rejectOld(Error("old background read"));
    await flush();
    assert.equal(reads, 2);
    assert.deepEqual(applied, [2]);
    assert.deepEqual(errors, []);
    assert.equal(clock.timers.size, 1);
  } finally { stop(); }
});

test("current read errors are handled and a later poll can recover", async t => {
  const { clock, startForegroundPolling } = fixture(t);
  const applied = [], errors = [];
  let reads = 0;
  const failure = Error("storage unavailable");
  const stop = startForegroundPolling({
    read: () => { if (++reads === 1) throw failure; return reads; },
    apply: value => applied.push(value), onError: error => errors.push(error), intervalMs: 1000,
  });
  try {
    await flush();
    assert.deepEqual(errors, [failure]);
    clock.tick(); await flush();
    assert.deepEqual(applied, [2]);
  } finally { stop(); }
});

test("hidden mount does no work and cleanup/remount cannot apply an older delayed read", async t => {
  const { clock, visible, startForegroundPolling } = fixture(t, false);
  const applied = [];
  let reads = 0, finishOld;
  const stopOld = startForegroundPolling({
    read: () => { reads++; return new Promise(resolve => { finishOld = resolve; }); },
    apply: value => applied.push(value), intervalMs: 1000,
  });
  assert.equal(reads, 0);
  assert.equal(clock.timers.size, 0);
  visible.set(true);
  assert.equal(reads, 1);
  stopOld(); stopOld();
  assert.equal(visible.size, 0);
  assert.equal(clock.timers.size, 0);
  const stopNew = startForegroundPolling({ read: () => "new mount", apply: value => applied.push(value), intervalMs: 1000 });
  try {
    await flush();
    finishOld("old mount"); await flush();
    assert.deepEqual(applied, ["new mount"]);
    assert.equal(visible.size, 1);
    assert.equal(clock.timers.size, 1);
  } finally { stopNew(); }
  assert.equal(visible.size, 0);
  assert.equal(clock.timers.size, 0);
});

test("foreground subscriptions detach hidden and coalesce newer notifications without applying stale snapshots", async t => {
  const { clock, visible, startForegroundSubscription } = fixture(t);
  const listeners = new Set(), applied = [], pending = [];
  let reads = 0, slow = false;
  const stop = startForegroundSubscription({
    read: () => { reads++; return slow ? new Promise(resolve => pending.push(resolve)) : reads; },
    apply: value => applied.push(value),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  });
  const notify = () => listeners.forEach(listener => listener());
  try {
    await flush();
    assert.deepEqual(applied, [1]);
    assert.equal(clock.timers.size, 0);
    slow = true;
    notify(); notify(); notify();
    assert.equal(reads, 2);
    pending.shift()(2); await flush();
    assert.equal(reads, 3);
    assert.deepEqual(applied, [1]);
    pending.shift()(3); await flush();
    assert.deepEqual(applied, [1, 3]);
    visible.set(false);
    assert.equal(listeners.size, 0);
    notify();
    assert.equal(reads, 3);
    slow = false;
    visible.set(true); await flush();
    assert.equal(reads, 4);
    assert.deepEqual(applied, [1, 3, 4]);
  } finally { stop(); }
  assert.equal(listeners.size, 0);
  assert.equal(visible.size, 0);
});
