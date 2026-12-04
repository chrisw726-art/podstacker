const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-typescript.cjs");
const { PlaybackController } = load("src/state/playbackController.ts");
const progressKey = "podstacker.playback.v1";
const clone = value => JSON.parse(JSON.stringify(value));
const flush = () => new Promise(setImmediate);
async function settle() { for (let i = 0; i < 12; i++) await flush(); }
const show = id => ({ id, title: "Show " + id, feedUrl: "https://feeds/" + id, source: "apple", addedAt: 1 });
const item = (id, showId = "p") => ({ podcast: show(showId), episode: { id, podcastId: showId, title: id, audioUrl: "https://audio/" + id }, uri: "file:///" + id + ".mp3" });

function fixture(options = {}) {
  const data = clone(options.data || {}), deleted = [], players = [];
  let queue = options.queue || [];
  const factory = {
    async configure() {},
    create(uri, clip) {
      const listeners = new Set();
      const player = {
        uri, clip, disposed: false,
        value: { loaded: true, playing: false, position: 0, duration: clip ? clip.end - clip.start : 600, finished: false },
        load() {}, status() { return { ...this.value }; },
        subscribe(listener) { this.savedListener = listener; listeners.add(listener); return () => listeners.delete(listener); },
        emit(patch) { Object.assign(this.value, patch); for (const listener of listeners) listener(this.status()); },
        play() { this.emit({ playing: true, finished: false }); },
        pause() { this.emit({ playing: false }); },
        async seek(position) { this.emit({ position, finished: false }); },
        controls() {}, dispose() { this.disposed = true; listeners.clear(); },
      };
      players.push(player); return player;
    },
  };
  const completion = {
    async shouldDelete() { return options.enabled !== false; },
    async deleteDownload(id) {
      assert.ok(players.at(-1).disposed, "detach the native audio owner before deleting its file");
      deleted.push(id); queue = queue.filter(entry => entry.episode.id !== id);
    },
  };
  const storage = {
    async readJson(key, fallback) { return clone(data[key] ?? fallback); },
    async writeJson(key, value) { data[key] = clone(value); },
  };
  return { controller: new PlaybackController(factory, storage, completion, { list: options.list ?? (async () => queue) }), players, deleted, data };
}

test("natural native completion auto-deletes once even when the final position is short of estimated duration", async () => {
  const f = fixture(), selected = item("current");
  await f.controller.play(selected.podcast, selected.episode, selected.uri);
  const native = f.players[0];
  native.emit({ position: 599.72, duration: 600, playing: false, finished: true });
  native.emit({ position: 599.72, duration: 600, playing: false, finished: true });
  await settle();
  assert.deepEqual(f.deleted, ["current"]);
  assert.equal(f.controller.getSnapshot().episode, null);
  assert.equal(f.data[progressKey].current.positionSeconds, 600);
  await f.controller.release();
});

test("rounded 100 percent without a native finish does not delete or stop the download", async () => {
  const f = fixture(), selected = item("current");
  await f.controller.play(selected.podcast, selected.episode, selected.uri);
  f.players[0].emit({ position: 599.72, duration: 600, playing: true, finished: false });
  await settle();
  assert.equal(Math.round(f.controller.getSnapshot().positionSeconds / 600 * 100), 100);
  assert.deepEqual(f.deleted, []); assert.equal(f.players[0].disposed, false);
  assert.equal(f.controller.getSnapshot().playing, true);
  await f.controller.release();
});

test("endpoint seeking remains protected, and later natural completion becomes eligible again", async () => {
  const f = fixture(), selected = item("current");
  await f.controller.play(selected.podcast, selected.episode, selected.uri);
  await f.controller.seekTo(600);
  f.players[0].emit({ position: 599.72, playing: false, finished: true });
  await settle(); assert.deepEqual(f.deleted, []);
  await f.controller.seekTo(590);
  f.players[0].emit({ position: 595, playing: true, finished: false });
  f.players[0].emit({ position: 599.72, playing: false, finished: true });
  await settle(); assert.deepEqual(f.deleted, ["current"]);
  await f.controller.release();
});

test("natural native completion preserves cross-podcast Downloads order and the next episode's resume", async () => {
  const ordered = [item("before", "other"), item("current", "one"), item("next", "two"), item("last", "three")];
  const f = fixture({ queue: ordered, data: { [progressKey]: { next: { positionSeconds: 57, durationSeconds: 600 } }, PIN_PLAYBACK: { keep: 4 }, "podstacker.pins.v1": { keep: [{ note: "keep me" }] } } });
  await f.controller.play(ordered[1].podcast, ordered[1].episode, ordered[1].uri);
  f.players[0].emit({ position: 599.72, playing: false, finished: true });
  await settle();
  assert.deepEqual(f.deleted, ["current"]);
  assert.equal(f.controller.getSnapshot().episode.id, "next");
  assert.equal(f.controller.getSnapshot().podcast.id, "two");
  assert.equal(f.controller.getSnapshot().positionSeconds, 57);
  assert.equal(f.controller.getSnapshot().playing, true);
  assert.deepEqual(f.players.map(player => player.uri), ["file:///current.mp3", "file:///next.mp3"]);
  assert.deepEqual(f.data.PIN_PLAYBACK, { keep: 4 });
  assert.deepEqual(f.data["podstacker.pins.v1"], { keep: [{ note: "keep me" }] });
  await f.controller.release();
});

test("native completion without auto-delete still advances the current Downloads order once", async () => {
  const ordered = [item("current", "one"), item("next", "two")], f = fixture({ queue: ordered, enabled: false });
  await f.controller.play(ordered[0].podcast, ordered[0].episode, ordered[0].uri);
  f.players[0].emit({ position: 599.72, playing: false, finished: true });
  await settle();
  assert.deepEqual(f.deleted, []); assert.equal(f.controller.getSnapshot().episode.id, "next");
  assert.equal(f.players.length, 2); await f.controller.release();
});

test("paused user intent and late events from replaced sources cannot auto-delete", async () => {
  const selected = item("current"), replacement = item("replacement", "second");
  for (const action of ["pause", "replace"]) {
    const f = fixture(); await f.controller.play(selected.podcast, selected.episode, selected.uri);
    const native = f.players[0];
    if (action === "pause") { await f.controller.pause(); native.emit({ position: 599.72, playing: false, finished: true }); }
    else {
      await f.controller.play(replacement.podcast, replacement.episode, replacement.uri);
      native.savedListener({ loaded: true, position: 599.72, duration: 600, playing: false, finished: true });
    }
    await settle(); assert.deepEqual(f.deleted, []);
    if (action === "replace") assert.equal(f.controller.getSnapshot().episode.id, "replacement");
    await f.controller.release();
  }
});

test("pin and audiobook completion never invokes podcast deletion", async () => {
  const selected = item("current");
  for (const mode of ["pin", "audiobook"]) {
    const f = fixture();
    if (mode === "pin") await f.controller.playPin(selected.podcast, selected.episode, selected.uri, { id: "pin", podcastId: "p", episodeId: "current", positionSeconds: 30, endSeconds: 40, title: "pin", createdAt: 1 });
    else {
      const book = { ...selected.podcast, id: "book", mediaKind: "audiobook" }, chapter = { ...selected.episode, podcastId: "book", mediaKind: "audiobook", bookId: "book", chapterIndex: 0 };
      await f.controller.playAudiobook(book, chapter, selected.uri, [{ podcast: book, episode: chapter, uri: selected.uri }]);
    }
    f.players[0].emit({ position: mode === "pin" ? 10 : 599.72, playing: false, finished: true });
    await settle(); assert.deepEqual(f.deleted, []); assert.equal(f.controller.getSnapshot().playing, false);
    await f.controller.release();
  }
});

test("unloaded or unknown-duration status does not qualify for destructive completion", async () => {
  for (const status of [{ loaded: false, duration: 600 }, { loaded: true, duration: 0 }]) {
    const f = fixture(), selected = item("current"); await f.controller.play(selected.podcast, selected.episode, selected.uri);
    f.players[0].emit({ ...status, position: 600, playing: false, finished: true });
    await settle(); assert.deepEqual(f.deleted, []); await f.controller.release();
  }
});


test("explicit on-screen Next starts the next Downloads item across podcasts at its saved position", async () => {
  const ordered = [item("current", "one"), item("next", "two")];
  const f = fixture({ queue: ordered, data: { [progressKey]: { next: { positionSeconds: 73, durationSeconds: 600 } } } });
  await f.controller.play(ordered[0].podcast, ordered[0].episode, ordered[0].uri);
  f.players[0].emit({ position: 88 }); await f.controller.pause();
  await f.controller.nextMedia({ autoplay: true });
  assert.equal(f.controller.getSnapshot().episode.id, "next");
  assert.equal(f.controller.getSnapshot().podcast.id, "two");
  assert.equal(f.controller.getSnapshot().positionSeconds, 73);
  assert.equal(f.controller.getSnapshot().playing, true);
  assert.equal(f.data[progressKey].current.positionSeconds, 88);
  assert.deepEqual(f.deleted, []);
  await f.controller.release();
});

test("hardware Next without an explicit playback request preserves paused intent", async () => {
  const ordered = [item("current", "one"), item("next", "two")], f = fixture({ queue: ordered });
  await f.controller.play(ordered[0].podcast, ordered[0].episode, ordered[0].uri);
  await f.controller.pause(); await f.controller.nextMedia();
  assert.equal(f.controller.getSnapshot().episode.id, "next");
  assert.equal(f.controller.getSnapshot().playing, false);
  await f.controller.release();
});

test("explicit Next at the end of Downloads does not resume or restart the current episode", async () => {
  const selected = item("last"), f = fixture({ queue: [selected] });
  await f.controller.play(selected.podcast, selected.episode, selected.uri);
  f.players[0].emit({ position: 88 }); await f.controller.pause();
  await f.controller.nextMedia({ autoplay: true });
  assert.equal(f.controller.getSnapshot().episode.id, "last");
  assert.equal(f.controller.getSnapshot().positionSeconds, 88);
  assert.equal(f.controller.getSnapshot().playing, false);
  assert.equal(f.players.length, 1); assert.deepEqual(f.deleted, []);
  await f.controller.release();
});

test("Pause while on-screen Next resolves cancels its pending autoplay request", async () => {
  const ordered = [item("current", "one"), item("next", "two")];
  let resolveQueue;
  const f = fixture({ list: () => new Promise(resolve => { resolveQueue = resolve; }) });
  await f.controller.play(ordered[0].podcast, ordered[0].episode, ordered[0].uri);
  await f.controller.pause();
  const pending = f.controller.nextMedia({ autoplay: true });
  await flush(); assert.ok(resolveQueue);
  await f.controller.pause(); resolveQueue(ordered); await pending;
  assert.equal(f.controller.getSnapshot().episode.id, "current");
  assert.equal(f.controller.getSnapshot().playing, false);
  assert.equal(f.players.length, 1);
  await f.controller.release();
});
