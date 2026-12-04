const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load-typescript.cjs');
const { PlaybackController } = load('src/state/playbackController.ts');
const KEY = 'podstacker.playback.v1';
const clone = value => JSON.parse(JSON.stringify(value));
const flush = () => new Promise(setImmediate);
async function settle() { for (let n = 0; n < 16; n++) await flush(); }
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const show = { id: 'p', title: 'Show', feedUrl: 'feed', source: 'apple', addedAt: 1 };
const item = id => ({ podcast: show, episode: { id, podcastId: 'p', title: id, audioUrl: 'https://audio/' + id }, uri: 'file:///' + id + '.mp3' });

function fixture(options = {}) {
  const data = clone(options.data ?? {}), players = [], deleted = [], events = [];
  const queue = options.queue ?? ['a', 'b', 'c'].map(item);
  let continuous = options.continuous ?? true;
  const factory = {
    async configure() {},
    create(uri, clip) {
      const listeners = new Set(), commands = new Set();
      const port = {
        uri, clip, disposed: false, playSources: [], remoteReady: false,
        value: { loaded: false, playing: false, position: 0, duration: clip ? clip.end - clip.start : 600, finished: false },
        status() { return { ...this.value }; },
        subscribe(listener) { listeners.add(listener); this.savedListener = listener; return () => listeners.delete(listener); },
        subscribeCommands(listener) { commands.add(listener); return () => commands.delete(listener); },
        emit(patch) { Object.assign(this.value, patch); for (const listener of [...listeners]) listener(this.status()); },
        command(command) { for (const listener of [...commands]) listener(command); },
        nativeCommand(command) { if (command === 'pause') this.pause(); else if (command === 'play' && this.remoteReady) this.play(); this.command(command); },
        prepareHandoff() { this.remoteReady = false; this.pause(); },
        reuseSource: !clip ? function(next) { this.remoteReady = false; this.pause(); this.uri = next; this.value = { loaded: false, playing: false, position: 0, duration: 600, finished: false }; events.push(['reuse', next]); } : undefined,
        load() { events.push(['load', this.uri]); if (options.holdLoad?.(this.uri, this)) return; this.emit({ loaded: true }); },
        async seek(position) { this.emit({ position, finished: false }); this.remoteReady = true; },
        play() { assert.equal(this.disposed, false); this.playSources.push(this.uri); this.emit({ playing: true, finished: false }); },
        pause() { this.emit({ playing: false }); },
        controls() {},
        dispose() { this.disposed = true; this.remoteReady = false; this.value.playing = false; listeners.clear(); commands.clear(); events.push(['dispose', this.uri]); },
      };
      players.push(port); return port;
    },
  };
  const storage = {
    async readJson(key, fallback) { return clone(data[key] ?? fallback); },
    async writeJson(key, value) { data[key] = clone(value); },
  };
  const completion = options.delete === undefined ? undefined : {
    async shouldDelete(id) { return typeof options.delete === 'function' ? options.delete(id) : options.delete; },
    async deleteDownload(id) {
      assert.ok(players.every(port => port.disposed || port.uri !== 'file:///' + id + '.mp3'), 'never delete a source still owned by the native player');
      if (options.onDelete) await options.onDelete(id, storage);
      deleted.push(id); events.push(['delete', id]);
    },
  };
  const controller = new PlaybackController(factory, storage, completion, { list: options.list ?? (async () => queue), shouldContinue: options.shouldContinue ?? (async () => continuous) });
  return { controller, data, players, deleted, events, queue, continuous(value) { continuous = value; } };
}
async function start(f, index = 0) { const selected = f.queue[index]; await f.controller.play(selected.podcast, selected.episode, selected.uri); }
async function finish(f) { f.players.at(-1).emit({ position: 599.72, duration: 600, playing: false, finished: true }); await settle(); }

test('pending reused source handoff releases either outgoing or requested download before deletion', async () => {
  for (const id of ['a', 'b']) {
    const f = fixture(), uri = deferred(); f.queue[1].resolveUri = () => uri.promise;
    await start(f); const original = f.players[0], pending = f.controller.nextMedia({ autoplay: true }); await settle();
    assert.equal(original.uri, 'file:///a.mp3');
    await f.controller.releaseDownloadedSources([id]);
    assert.equal(original.disposed, true, 'release actual outgoing owner while the next URI is pending: ' + id);
    uri.resolve(f.queue[1].uri); await pending;
    assert.equal(f.controller.getSnapshot().episode, null);
    await f.controller.release();
  }
});

test('Continuous Play off still permits auto-delete of the completed download', async () => {
  const f = fixture({ continuous: false, delete: true }); await start(f); await finish(f);
  assert.deepEqual(f.deleted, ['a']); assert.equal(f.players.length, 1); assert.equal(f.players[0].disposed, true);
  assert.equal(f.controller.getSnapshot().episode, null); await f.controller.release();
});

test('turning Continuous Play off while the successor loads prevents automatic playback', async () => {
  let held; const f = fixture({ holdLoad(uri, port) { if (uri === 'file:///b.mp3') { held = port; return true; } return false; } });
  await start(f); await finish(f); assert.ok(held);
  f.continuous(false); held.emit({ loaded: true }); await settle();
  assert.equal(f.controller.getSnapshot().episode.id, 'b'); assert.equal(f.controller.getSnapshot().playing, false);
  assert.deepEqual(held.playSources, ['file:///a.mp3']); await f.controller.release();
});

test('Pause and Resume while the next URI resolves only arm the next source', async () => {
  for (const resume of [false, true]) {
    const f = fixture(), uri = deferred(); f.queue[1].resolveUri = () => uri.promise;
    await start(f); const port = f.players[0], initialPlays = port.playSources.length;
    const pending = f.controller.nextMedia({ autoplay: true }); await settle();
    await f.controller.pause(); if (resume) await f.controller.resume();
    assert.equal(port.playSources.length, initialPlays, 'Resume cannot replay the outgoing source');
    uri.resolve(f.queue[1].uri); await pending;
    assert.equal(f.controller.getSnapshot().episode.id, 'b'); assert.equal(f.controller.getSnapshot().playing, resume);
    assert.equal(f.players.length, 1); await f.controller.release();
  }
});

test('native Pause during deferred URI lookup preserves pause intent for the successor', async () => {
  const f = fixture(), uri = deferred(); f.queue[1].resolveUri = () => uri.promise;
  await start(f); const port = f.players[0], pending = f.controller.nextMedia({ autoplay: true }); await settle();
  port.nativeCommand('pause'); uri.resolve(f.queue[1].uri); await pending;
  assert.equal(f.controller.getSnapshot().episode.id, 'b'); assert.equal(f.controller.getSnapshot().playing, false);
  await f.controller.release();
});

test('native Play during deferred URI lookup cannot restart the outgoing source', async () => {
  const f = fixture(), uri = deferred(); f.queue[1].resolveUri = () => uri.promise;
  await start(f); const port = f.players[0], initialPlays = port.playSources.length;
  const pending = f.controller.nextMedia({ autoplay: true }); await settle(); port.nativeCommand('play');
  assert.equal(port.playSources.length, initialPlays);
  uri.resolve(f.queue[1].uri); await pending; assert.equal(f.controller.getSnapshot().playing, true);
  await f.controller.release();
});

test('explicit Resume while the final automatic policy lookup resolves preserves completion cleanup', async () => {
  const policy = deferred(); let policyReads = 0, enabled = true;
  const f = fixture({ delete: true, shouldContinue: async () => ++policyReads === 3 ? policy.promise : enabled });
  await start(f); await finish(f); assert.equal(policyReads, 3);
  assert.equal(f.controller.getSnapshot().episode.id, 'b'); await f.controller.resume();
  enabled = false; policy.resolve(false); await settle(); assert.equal(f.controller.getSnapshot().playing, true);
  await finish(f); assert.deepEqual(f.deleted, ['a', 'b']); await f.controller.release();
});

test('seeking while the final automatic policy lookup resolves does not override Continuous Play off', async () => {
  const policy = deferred(); let policyReads = 0;
  const f = fixture({ shouldContinue: async () => ++policyReads === 3 ? policy.promise : true });
  await start(f); await finish(f); assert.equal(policyReads, 3); await f.controller.seekTo(25);
  policy.resolve(false); await settle(); assert.equal(f.controller.getSnapshot().positionSeconds, 25);
  assert.equal(f.controller.getSnapshot().playing, false); await f.controller.release();
});

test('outgoing download deletion cannot overwrite replacement progress with a stale storage map', async () => {
  const deletion = deferred(); let deletionRead = false;
  const f = fixture({ delete: true, async onDelete(id, storage) {
    // downloads.deleteDownload clears the shared playback map via async read/write.
    const map = await storage.readJson(KEY, {}); deletionRead = true; await deletion.promise;
    delete map[id]; await storage.writeJson(KEY, map);
  } });
  await start(f); await finish(f); assert.equal(deletionRead, true); assert.equal(f.controller.getSnapshot().episode.id, 'b');
  f.players[0].emit({ position: 91, playing: true, finished: false }); await settle();
  deletion.resolve(); await settle(); assert.equal(f.data[KEY].b.positionSeconds, 91);
  assert.equal(f.data[KEY].a, undefined); await f.controller.release();
});

test('a newer explicit episode request wins over a deferred source handoff', async () => {
  const f = fixture(), uri = deferred(); f.queue[1].resolveUri = () => uri.promise;
  await start(f); const pending = f.controller.nextMedia({ autoplay: true }); await settle();
  const last = f.queue[2]; await f.controller.play(last.podcast, last.episode, last.uri);
  uri.resolve(f.queue[1].uri); await pending;
  assert.equal(f.controller.getSnapshot().episode.id, 'c'); assert.equal(f.players.length, 1);
  assert.equal(f.players[0].uri, last.uri); await f.controller.release();
});

test('rapid Next requests discard the older queue lookup when the latest request resolves first', async () => {
  const lookups = [], f = fixture({ list() { const lookup = deferred(); lookups.push(lookup); return lookup.promise; } });
  await start(f); const older = f.controller.nextMedia({ autoplay: true }), latest = f.controller.nextMedia({ autoplay: true });
  await settle(); assert.equal(lookups.length, 2);
  lookups[1].resolve([f.queue[0], f.queue[2]]); await settle();
  // The latest source's URI membership check re-reads the queue once more.
  if (lookups[2]) lookups[2].resolve([f.queue[0], f.queue[2]]);
  await latest; lookups[0].resolve(f.queue); await older;
  assert.equal(f.controller.getSnapshot().episode.id, 'c'); assert.equal(f.players.length, 1);
  await f.controller.release();
});

test('a pending reusable handoff disposes its outgoing owner when a pin or audiobook takes over', async () => {
  for (const kind of ['pin', 'book']) {
    const f = fixture(), uri = deferred(); f.queue[1].resolveUri = () => uri.promise;
    await start(f); const outgoing = f.players[0], pending = f.controller.nextMedia({ autoplay: true }); await settle();
    if (kind === 'pin') await f.controller.playPin(show, f.queue[2].episode, f.queue[2].uri, { id: 'pin', podcastId: 'p', episodeId: 'c', positionSeconds: 10, endSeconds: 20, title: 'Moment', createdAt: 1 });
    else {
      const episode = { ...f.queue[2].episode, id: 'chapter', mediaKind: 'audiobook', bookId: 'book' };
      await f.controller.playAudiobook(show, episode, 'file:///chapter.mp3', [{ podcast: show, episode, uri: 'file:///chapter.mp3' }]);
    }
    assert.equal(outgoing.disposed, true); uri.resolve(f.queue[1].uri); await pending;
    assert.equal(f.players.length, 2); assert.equal(f.controller.getSnapshot().pin?.id ?? f.controller.getSnapshot().episode.id, kind === 'pin' ? 'pin' : 'chapter');
    await f.controller.release();
  }
});

test('failure resolving the automatic successor preserves the completed download', async () => {
  const f = fixture({ delete: true }); f.queue[1].resolveUri = async () => { throw Error('missing source'); };
  await start(f); await finish(f); assert.deepEqual(f.deleted, []); assert.equal(f.players[0].disposed, true);
  assert.equal(f.controller.getSnapshot().episode, null); await f.controller.release();
});

test('an old ended event cannot finish a reused replacement or overwrite its independent resume', async () => {
  const f = fixture({ data: { [KEY]: { b: { positionSeconds: 87, durationSeconds: 600, updatedAt: 1 } } } });
  await start(f); const port = f.players[0], stale = port.savedListener; port.emit({ position: 42 }); await settle();
  await f.controller.nextMedia({ autoplay: true }); stale({ loaded: true, playing: false, position: 600, duration: 600, finished: true }); await settle();
  assert.equal(f.controller.getSnapshot().episode.id, 'b'); assert.equal(f.controller.getSnapshot().positionSeconds, 87);
  assert.equal(f.data[KEY].a.positionSeconds, 42); assert.equal(f.data[KEY].b.positionSeconds, 87);
  await f.controller.release();
});
