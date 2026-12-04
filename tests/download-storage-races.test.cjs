const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load-typescript.cjs');
const clone = value => JSON.parse(JSON.stringify(value));
const flush = () => new Promise(setImmediate);
const KEYS = { DOWNLOADS: 'downloads', PLAYBACK: 'playback', LIBRARY: 'library', PINS: 'pins' };
const record = (id, patch = {}) => ({ episodeId: id, podcastId: 'p', episodeTitle: id, audioUrl: 'https://audio/' + id, status: 'done', progress: 1, ...patch });

function fixture(initial, options = {}) {
  const data = { downloads: clone(initial), playback: { keep: { positionSeconds: 45 } }, library: { p: { id: 'p', title: 'Show' } }, pins: {} };
  const files = new Set(Object.values(initial).map(item => item.localUri || 'file:///test/podstacker/' + item.episodeId + '.mp3'));
  const transfers = new Map(), deleted = [], writes = [];
  let barrier = null, fileBarrier = null, directoryScans = 0, pinWrites = Promise.resolve();
  const storage = {
    KEYS,
    async readJson(key, fallback) {
      if (key === KEYS.DOWNLOADS && options.rawDownloads !== undefined) {
        try { return JSON.parse(options.rawDownloads); } catch { return clone(fallback); }
      }
      return clone(data[key] ?? fallback);
    },
    async readJsonStrict(key, fallback) {
      if (key === KEYS.DOWNLOADS && options.rawDownloads !== undefined) return JSON.parse(options.rawDownloads);
      return clone(data[key] ?? fallback);
    },
    async writeJson(key, value) {
      const snapshot = clone(value);
      if (barrier && !barrier.used && key === KEYS.DOWNLOADS && barrier.when(snapshot)) {
        barrier.used = true; barrier.enter(); await barrier.pending;
      }
      data[key] = snapshot; writes.push({ key, value: clone(snapshot) });
    },
  };
  const fs = {
    documentDirectory: 'file:///test/',
    async getInfoAsync(uri) {
      if (fileBarrier && !fileBarrier.used && fileBarrier.uri === uri) { fileBarrier.used = true; fileBarrier.enter(); await fileBarrier.pending; }
      return { exists: uri.endsWith('/') || files.has(uri), isDirectory: uri.endsWith('/'), size: files.has(uri) ? 5000 : 0 };
    },
    async makeDirectoryAsync() {},
    async deleteAsync(uri) { deleted.push(uri); files.delete(uri); },
    async readDirectoryAsync() { directoryScans++; throw Error('Audio deletion must not scan and remove arbitrary directory files'); },
    createDownloadResumable(_url, uri) {
      return {
        downloadAsync() { return new Promise(resolve => transfers.set(uri, () => { files.add(uri); resolve({ uri, status: 200, headers: { 'content-type': 'audio/mpeg' } }); })); },
        async pauseAsync() {},
      };
    },
  };
  const api = load('src/state/downloads.ts', {
    'expo-file-system/legacy': fs,
    '../lib/storage': storage,
    './pinStore': {
      async getAllPins() { await pinWrites; return clone(data.pins); },
      mutatePins(fn) { const task = pinWrites.catch(() => {}).then(() => fn(data.pins)); pinWrites = task.catch(() => {}); return task; },
    },
    '../lib/downloadTransport': { getDownloadRequestUrl: uri => uri, validateDownloadResponse() {}, getDownloadErrorMessage: error => error.message },
  });
  return {
    api, data, files, deleted, writes,
    get directoryScans() { return directoryScans; },
    blockWrite(when) {
      let enter, release;
      const entered = new Promise(resolve => { enter = resolve; });
      const pending = new Promise(resolve => { release = resolve; });
      barrier = { when, enter, pending, used: false };
      return { entered, release };
    },
    blockFileInfo(uri) {
      let enter, release;
      const entered = new Promise(resolve => { enter = resolve; });
      const pending = new Promise(resolve => { release = resolve; });
      fileBarrier = { uri, enter, pending, used: false };
      return { entered, release };
    },
    finish(id) { const done = transfers.get('file:///test/podstacker/' + id + '.mp3'); assert.ok(done, 'A controlled transfer must exist'); done(); },
  };
}

for (const mode of ['archive', 'restore']) {
  const archived = mode === 'restore';
  test(mode + ' classification survives another download completing during its durable write', async () => {
    const f = fixture({ A: record('A', archived ? { archivedAt: 123 } : {}), B: record('B', { status: 'paused', progress: .2 }) });
    await f.api.ensureDownloadsReady(); await f.api.resumeDownload('B');
    const gate = f.blockWrite(map => !!map.A?.archivedAt === !archived);
    const changing = archived ? f.api.restoreArchivedDownload('A') : f.api.archiveDownload('A');
    await gate.entered;
    f.finish('B'); await flush(); gate.release(); await changing; await flush(); await flush();
    assert.equal(f.data.downloads.B.status, 'done');
    assert.equal(!!f.api.getStoredDownloads().A.archivedAt, !archived);
    assert.equal(!!f.data.downloads.A.archivedAt, !archived, 'Restart must preserve the same classification shown in memory');
    assert.ok(f.files.has('file:///test/podstacker/A.mp3'));
    assert.deepEqual(f.data.playback, { keep: { positionSeconds: 45 } });
  });

  test(mode + ' classification survives a newly queued download snapshot', async () => {
    const f = fixture({ A: record('A', archived ? { archivedAt: 123 } : {}) });
    await f.api.ensureDownloadsReady();
    const gate = f.blockWrite(map => !!map.A?.archivedAt === !archived);
    const changing = archived ? f.api.restoreArchivedDownload('A') : f.api.archiveDownload('A');
    await gate.entered;
    const enqueue = f.api.enqueueDownload('p', { id: 'C', podcastId: 'p', title: 'New', audioUrl: 'https://audio/C' });
    await flush(); gate.release(); await changing; await enqueue;
    assert.ok(f.data.downloads.C);
    assert.equal(!!f.data.downloads.A.archivedAt, !archived);
    assert.equal(!!f.api.getStoredDownloads().A.archivedAt, !archived);
    assert.ok(f.files.has('file:///test/podstacker/A.mp3'));
  });
}

test('deleting a record cannot be undone by a concurrent download completion snapshot', async () => {
  const f = fixture({ A: record('A'), B: record('B', { status: 'paused', progress: .2 }) });
  await f.api.ensureDownloadsReady(); await f.api.resumeDownload('B');
  const gate = f.blockWrite(map => !map.A);
  const deleting = f.api.deleteDownload('A'); await gate.entered;
  f.finish('B'); await flush(); gate.release(); await deleting; await flush(); await flush();
  assert.equal(f.data.downloads.B.status, 'done');
  assert.equal(f.data.downloads.A, undefined, 'Restart must not resurrect the deleted download record');
  assert.equal(f.api.getStoredDownloads().A, undefined);
});

for (const rawDownloads of ['{"broken":', 'null', '[]', '{"A":null}']) {
  test('malformed download records fail closed without overwriting saved records: ' + rawDownloads, async () => {
    const f = fixture({ A: record('A', { archivedAt: 123 }) }, { rawDownloads });
    const before = clone(f.data.downloads);
    await assert.rejects(f.api.ensureDownloadsReady());
    assert.deepEqual(f.data.downloads, before);
    assert.equal(f.writes.filter(write => write.key === KEYS.DOWNLOADS).length, 0);
    assert.equal(f.deleted.length, 0);
    assert.ok(f.files.has('file:///test/podstacker/A.mp3'));
  });
}

test('ordinary deletion retains a physical audio file still owned by an archived record', async () => {
  const shared = 'file:///test/podstacker/shared.mp3';
  const f = fixture({ A: record('A', { archivedAt: 123, localUri: shared }), B: record('B', { localUri: shared }) });
  await f.api.ensureDownloadsReady(); await f.api.deleteDownload('B');
  assert.ok(f.files.has(shared)); assert.equal(f.deleted.length, 0);
  assert.equal(f.data.downloads.B, undefined); assert.equal(f.data.downloads.A.archivedAt, 123);
  await f.api.deleteDownload('A', { includeArchived: true });
  assert.equal(f.files.has(shared), false); assert.deepEqual(f.deleted, [shared]);
});

test('clear all downloads uses known regular records, leaving archives, clips and untracked files untouched', async () => {
  const f = fixture({ A: record('A', { archivedAt: 123 }), B: record('B') });
  const unknown = 'file:///test/podstacker/untracked-but-owned-by-user.mp3';
  const clip = 'file:///test/podstacker-pin-clips/keep.m4a';
  f.files.add(unknown); f.files.add(clip);
  await f.api.ensureDownloadsReady(); await f.api.clearAllDownloads();
  assert.equal(f.api.getStoredDownloads().B, undefined); assert.equal(f.data.downloads.B, undefined);
  assert.equal(f.api.getArchivedDownloads()[0].episodeId, 'A');
  assert.ok(f.files.has('file:///test/podstacker/A.mp3')); assert.ok(f.files.has(unknown)); assert.ok(f.files.has(clip));
  assert.equal(f.directoryScans, 0);
  assert.deepEqual(f.deleted, ['file:///test/podstacker/B.mp3']);
});

test('ordinary deletion queued behind an archive must recheck archive protection inside its transaction', async () => {
  const f = fixture({ A: record('A') }); await f.api.ensureDownloadsReady();
  const uri = 'file:///test/podstacker/A.mp3', gate = f.blockFileInfo(uri);
  const archiving = f.api.archiveDownload('A'); await gate.entered;
  const deleting = f.api.deleteDownload('A');
  const rejected = assert.rejects(deleting, /archiv/i);
  await flush(); gate.release(); await archiving; await rejected;
  assert.ok(f.files.has(uri)); assert.ok(f.data.downloads.A.archivedAt);
});

test('bulk cleanup queued behind an archive selects only regular records after acquiring its transaction', async () => {
  const f = fixture({ A: record('A'), B: record('B') }); await f.api.ensureDownloadsReady();
  const uri = 'file:///test/podstacker/A.mp3', gate = f.blockFileInfo(uri);
  const archiving = f.api.archiveDownload('A'); await gate.entered;
  const clearing = f.api.clearAllDownloads(); await flush(); gate.release();
  await archiving; await clearing;
  assert.ok(f.files.has(uri)); assert.ok(f.data.downloads.A.archivedAt);
  assert.equal(f.data.downloads.B, undefined); assert.equal(f.directoryScans, 0);
});
