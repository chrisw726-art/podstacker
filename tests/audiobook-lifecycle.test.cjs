const { test } = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { create, act } = require("react-test-renderer");
const load = require("./load-typescript.cjs");

global.IS_REACT_ACT_ENVIRONMENT = true;
const clone = value => JSON.parse(JSON.stringify(value));
const flush = () => new Promise(setImmediate);
const DL = "podstacker.audiobooks.downloads.v1", CAT = "podstacker.audiobooks.catalog.v1";
const PROGRESS = "podstacker.audiobooks.playback.v1";
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const book = {
  id: "42", source: "librivox", title: "Book", authors: ["Author"], narrators: [],
  url: "https://librivox.org/book", genres: [],
  chapters: [0, 1, 2].map(index => ({
    id: "librivox:book:42:chapter:" + index, bookId: "42", index,
    title: "Chapter " + index, audioUrl: "https://archive.org/audio/" + index + ".mp3", durationSeconds: 120,
  })),
};
function visibilityFixture(active = true) {
  const listeners = new Set();
  return {
    getSnapshot: () => active,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    set(value) { if (active === value) return; active = value; for (const listener of [...listeners]) listener(); },
    listenerCount: () => listeners.size,
  };
}
function fixture(options = {}) {
  const visibility = visibilityFixture(options.active ?? true);
  const data = clone(options.data ?? {}), reads = [], writes = [], requests = [];
  const polling = load("src/lib/foregroundPolling.ts", { "./appVisibility": { appVisibility: visibility } });
  const fs = {
    documentDirectory: "file:///app/",
    makeDirectoryAsync: () => options.initialization ?? Promise.resolve(),
    getInfoAsync: async () => ({ exists: true }),
    deleteAsync: async () => {},
    createDownloadResumable(url, uri, _options, progress) {
      const pending = deferred(), request = { ...pending, url, uri, progress };
      requests.push(request);
      return {
        downloadAsync: () => pending.promise,
        resumeAsync: () => pending.promise,
        pauseAsync: async () => { pending.resolve(); return { resumeData: "10" }; },
      };
    },
  };
  const api = load("src/state/audiobookDownloads.ts", {
    "expo-file-system/legacy": fs,
    "../lib/appVisibility": { appVisibility: visibility },
    "../lib/foregroundPolling": polling,
    "../lib/downloadTransport": load("src/lib/downloadTransport.ts"),
    "../lib/storage": {
      readJson(key, fallback) {
        reads.push(key);
        return options.read ? options.read(key, fallback) : Promise.resolve(clone(data[key] ?? fallback));
      },
      async writeJson(key, value) { writes.push(key); data[key] = clone(value); },
    },
  });
  return { api, visibility, data, reads, writes, requests };
}
async function mountHook(hook) {
  let current, renderer;
  const renders = [];
  function Harness() { current = hook(); renders.push(clone(current)); return null; }
  await act(async () => { renderer = create(React.createElement(Harness)); await flush(); });
  return {
    current: () => current, renders,
    async close() { if (renderer) { await act(async () => renderer.unmount()); renderer = undefined; } },
  };
}
async function settle(action) { await act(async () => { action(); await flush(); }); }

test("audiobook progress reads only while visible and discards a read spanning hide and resume", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const pending = [];
  const f = fixture({ read(key) { assert.equal(key, PROGRESS); const read = deferred(); pending.push(read); return read.promise; } });
  const hook = await mountHook(f.api.useAudiobookProgress);
  try {
    assert.equal(pending.length, 1);
    await settle(() => t.mock.timers.tick(5000));
    assert.equal(pending.length, 1, "a slow read must not overlap another poll");
    await settle(() => f.visibility.set(false));
    const hiddenRenders = hook.renders.length;
    await settle(() => t.mock.timers.tick(60000));
    assert.equal(pending.length, 1, "background time must not create storage reads");
    await settle(() => f.visibility.set(true));
    assert.equal(pending.length, 1, "resume waits for the prior read to settle");
    const stale = { old: { positionSeconds: 5, durationSeconds: 20, updatedAt: 1 } };
    await settle(() => pending[0].resolve(stale));
    assert.equal(pending.length, 2, "resume refreshes once after the old read settles");
    assert.equal(hook.renders.length, hiddenRenders, "the old foreground result must never be applied");
    const latest = { chapter: { positionSeconds: 15, durationSeconds: 20, updatedAt: 2 } };
    await settle(() => pending[1].resolve(latest));
    assert.deepEqual(hook.current(), latest);
    await settle(() => t.mock.timers.tick(1000));
    assert.equal(pending.length, 3);
    await settle(() => f.visibility.set(false));
    const beforeHiddenResult = hook.renders.length;
    await settle(() => pending[2].resolve(stale));
    await settle(() => t.mock.timers.tick(60000));
    assert.equal(hook.renders.length, beforeHiddenResult);
    assert.equal(pending.length, 3);
    await settle(() => f.visibility.set(true));
    assert.equal(pending.length, 4);
    await hook.close();
    assert.equal(f.visibility.listenerCount(), 0);
    await settle(() => { pending[3].resolve(latest); t.mock.timers.tick(60000); f.visibility.set(false); f.visibility.set(true); });
    assert.equal(pending.length, 4, "unmount releases both the interval and visibility listener");
  } finally { await hook.close(); }
});

test("audiobook progress mounted hidden waits for resume and recovers after storage rejection", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let rejectRead = true;
  const latest = { chapter: { positionSeconds: 25, durationSeconds: 90, updatedAt: 3 } };
  const f = fixture({ active: false, read() { return rejectRead ? Promise.reject(Error("Storage busy")) : Promise.resolve(latest); } });
  const hook = await mountHook(f.api.useAudiobookProgress);
  try {
    await settle(() => t.mock.timers.tick(60000));
    assert.equal(f.reads.length, 0);
    await settle(() => f.visibility.set(true));
    assert.equal(f.reads.length, 1);
    assert.deepEqual(hook.current(), {});
    rejectRead = false;
    await settle(() => t.mock.timers.tick(1000));
    assert.equal(f.reads.length, 2);
    assert.deepEqual(hook.current(), latest);
  } finally { await hook.close(); }
});

test("audiobook download initialization finishing hidden resyncs records and readiness on resume", async () => {
  const initialization = deferred(), chapter = book.chapters[0];
  const stored = { chapter, bookId: book.id, bookTitle: book.title, authors: book.authors, status: "queued", progress: 0, requestedAt: 1 };
  const f = fixture({ initialization: initialization.promise, data: { [DL]: { [chapter.id]: stored }, [CAT]: { [book.id]: book } } });
  const hook = await mountHook(f.api.useAudiobookDownloads);
  try {
    assert.equal(hook.current().ready, false);
    await settle(() => f.visibility.set(false));
    const before = hook.renders.length;
    await settle(() => initialization.resolve());
    assert.equal(hook.renders.length, before);
    assert.equal(hook.current().ready, false);
    assert.equal(f.data[DL][chapter.id].status, "paused", "initialization persistence must still finish hidden");
    await settle(() => f.visibility.set(true));
    assert.equal(hook.current().ready, true);
    assert.equal(hook.current().error, undefined);
    assert.equal(hook.current().records[0].status, "paused");
    await hook.close();
    assert.equal(f.visibility.listenerCount(), 0);
  } finally { await hook.close(); }
});

test("audiobook download setup errors settling hidden appear only after resume", async () => {
  const initialization = deferred(), f = fixture({ initialization: initialization.promise });
  const hook = await mountHook(f.api.useAudiobookDownloads);
  try {
    await settle(() => f.visibility.set(false));
    const before = hook.renders.length;
    await settle(() => initialization.reject(Error("No storage")));
    assert.equal(hook.renders.length, before);
    assert.equal(hook.current().error, undefined);
    await settle(() => f.visibility.set(true));
    assert.equal(hook.current().ready, false);
    assert.match(hook.current().error, /Could not open audiobook downloads/);
  } finally { await hook.close(); }
});

test("hidden audiobook download notifications do not render while the queue and persistence keep running", async () => {
  const f = fixture(), hook = await mountHook(f.api.useAudiobookDownloads);
  try {
    assert.equal(hook.current().ready, true);
    await settle(() => f.visibility.set(false));
    const before = hook.renders.length;
    await act(async () => { await f.api.enqueueAudiobookChapters(book); await flush(); });
    assert.equal(f.requests.length, 2);
    await settle(() => {
      for (let i = 0; i < 40; i++) f.requests[0].progress({ totalBytesWritten: i, totalBytesExpectedToWrite: 100 });
      f.requests[0].resolve({ uri: f.requests[0].uri, status: 200, headers: { "content-type": "audio/mpeg" } });
    });
    assert.equal(f.requests.length, 3, "a completion must advance the backend queue while hidden");
    assert.equal(f.data[DL][book.chapters[0].id].status, "done");
    assert.equal(hook.renders.length, before);
    await settle(() => f.visibility.set(true));
    assert.equal(hook.current().records.length, 3);
    assert.equal(hook.current().records.find(record => record.chapter.id === book.chapters[0].id).status, "done");
    await hook.close();
    const afterUnmount = hook.renders.length;
    await settle(() => f.requests[1].progress({ totalBytesWritten: 50, totalBytesExpectedToWrite: 100 }));
    assert.equal(hook.renders.length, afterUnmount);
    assert.equal(f.visibility.listenerCount(), 0);
    await settle(() => {
      for (const request of f.requests.slice(1)) request.resolve({ uri: request.uri, status: 200, headers: { "content-type": "audio/mpeg" } });
    });
  } finally { await hook.close(); }
});
