const { test } = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { create, act } = require("react-test-renderer");
const load = require("./load-typescript.cjs");
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise(setImmediate);

function createVisibility(initial = true) {
  let foreground = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => foreground,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    set(value) { foreground = value; listeners.forEach(listener => listener()); },
    get listeners() { return listeners.size; },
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

async function screen(options = {}) {
  const calls = [];
  const records = options.records || Object.fromEntries(["first", "second"].map(id => [id, {
    episodeId: id, podcastId: "p", episodeTitle: id, status: "done", audioUrl: "https://audio/" + id,
  }]));
  const player = {
    episode: { id: "first" }, pin: { id: "pin" }, playing: true, positionSeconds: 3, durationSeconds: 10,
    async play(_podcast, episode, uri) { calls.push(["play", episode.id, uri]); },
    async pause() { calls.push(["pause"]); },
    async resume() { calls.push(["resume"]); },
    async release() { calls.push(["release"]); if (options.release) await options.release(); calls.push(["released"]); },
    ...(options.player || {}),
  };
  const Context = React.createContext(player);
  let revision = 0;
  const visibility = createVisibility(options.foreground ?? true);
  const libraryListeners = new Set(), downloadListeners = new Set();
  const reads = { library: 0, episodes: 0, downloads: 0, playback: 0 };
  const foreground = load("src/lib/foregroundPolling.ts", { "./appVisibility": { appVisibility: visibility } });
  const order = load("src/lib/listOrder.ts");
  const saved = {};
  const preferences = load("src/state/listPreferences.ts", { "../lib/listOrder": order, "../lib/storage": { readJson: async (_key, fallback) => saved.preferences || fallback, writeJson: async (_key, value) => { saved.preferences = value; } } });
  const renderList = props => React.createElement("FlatList", props, props.data.length ? props.data.map((item, index) => React.createElement(item.kind === "download" ? "Row" : "HeadingRow", { key: item.key, episodeId: item.record?.episodeId }, props.renderItem({ item, drag: () => calls.push(["drag", item.record?.episodeId]), isActive: false, getIndex: () => index }))) : props.ListEmptyComponent);
  const Screen = load("app/(tabs)/downloads.tsx", {
    "../../src/components/EpisodeDeletionDialog": { useEpisodeDeletion: () => ({ requestDeleteEpisodes: async ids => { for (const id of ids) { if (player.episode?.id === id) await player.release(); calls.push(["delete", id]); } } }) },
    "../../src/lib/foregroundPolling": foreground,
    "react-native-draggable-flatlist": { default: renderList },
    "../../src/lib/listOrder": order,
    "../../src/state/listPreferences": preferences,
    "../../src/components/PullDownControls": { default: ({open,onChange,children}) => React.createElement("View", null, React.createElement("Pressable", { testID: "downloads-controls-toggle", onPress: () => onChange(!open) }), open ? children : null) },
    "react-native": {
      View: "View", Text: "Text", Pressable: "Pressable", Image: "Image", Alert: { alert() {} },
      FlatList: props => React.createElement("FlatList", null, props.data.length ? props.data.map(item =>
        React.createElement(item.kind === "download" ? "Row" : "HeadingRow", { key: item.key, episodeId: item.record?.episodeId }, props.renderItem({ item }))) : props.ListEmptyComponent),
    },
    "../../src/theme/ThemeProvider": { useTheme: () => ({}) },
    "../../src/state/library": {
      async getLibrary() { reads.library++; return options.libraryRead ? options.libraryRead() : options.library || {}; },
      async getEpisodesForPodcast(id) { reads.episodes++; return options.episodes?.[id] || []; },
      subscribeLibrary(listener) { libraryListeners.add(listener); return () => libraryListeners.delete(listener); },
    },
    "../../src/lib/downloadPresentation": load("src/lib/downloadPresentation.ts"),
    "../../src/components/Metal": {
      MetalSurface: props => React.createElement("MetalSurface", props, props.children),
      MetalPlayButton: props => React.createElement("Pressable", { ...props }, React.createElement("Text", null, props.playing ? "⏸" : "▶")),
      MetalButton: props => React.createElement("Pressable", { ...props }, React.createElement("Text", null, props.label)),
    },
    "../../src/state/player": { PlayerContext: Context },
    "../../src/state/downloads": {
      getDownloadRevision: () => revision,
      getAllDownloads: () => { reads.downloads++; return records; },
      subscribeDownloads(listener) { downloadListeners.add(listener); return () => downloadListeners.delete(listener); },
      getPlaybackUri: id => "file:///test/" + id + ".mp3",
      async deleteDownload(id) { calls.push(["delete", id]); },
      async retryDownload(id) { calls.push(["retry", id]); },
      async clearAllDownloads() { calls.push(["clear"]); },
    },
    "expo-file-system/legacy": { documentDirectory: "file:///test/", getInfoAsync: options.info || (async () => ({ exists: true })) },
    "../../src/lib/storage": { KEYS: { PLAYBACK: "playback" }, async readJson() { reads.playback++; return options.playback || {}; } },
    "react-native-gesture-handler/Swipeable": {
      default: props => React.createElement("Swipeable", null, props.children, props.renderRightActions()),
    },
    "react-native-gesture-handler": { GestureHandlerRootView: "GestureHandlerRootView" },
  }).default;
  let renderer;
  await act(async () => { renderer = create(React.createElement(Screen)); await flush(); });
  const rows = () => renderer.root.findAllByType("Row");
  const button = (index, label) => rows()[index].findAllByType("Pressable").find(node =>
    typeof node.props.onPress === "function" && !String(node.props.testID || "").startsWith("download-drag-") && node.findAllByType("Text").some(text => text.children.join("") === label));
  const toggleControls = async () => { await act(async () => renderer.root.findAllByType("Pressable").find(node => node.props.testID === "downloads-controls-toggle").props.onPress()); };
  return { calls, renderer, button, rows, records, saved, preferences, toggleControls, visibility, reads, libraryListeners, downloadListeners,
    notifyLibrary() { libraryListeners.forEach(listener => listener()); },
    notifyDownloads() { downloadListeners.forEach(listener => listener()); },
    invalidate() { revision++; }, async close() { await act(async () => renderer.unmount()); } };
}

test("same-episode pin -> Downloads starts full episode in one tap", async () => {
  const f = await screen();
  try {
    await act(async () => f.button(0, "▶").props.onPress());
    assert.deepEqual(f.calls, [["play", "first", "file:///test/first.mp3"]]);
  } finally { await f.close(); }
});

test("active download deletion awaits playback release before deleting audio", async () => {
  let finish;
  const f = await screen({ release: () => new Promise(resolve => { finish = resolve; }) });
  try {
    const pending = f.button(0, "Delete").props.onPress();
    assert.deepEqual(f.calls, [["release"]]);
    finish();
    await pending;
    assert.deepEqual(f.calls, [["release"], ["released"], ["delete", "first"]]);
  } finally { await f.close(); }
});

test("a slower older file check cannot override a newer Downloads selection", async () => {
  let first;
  const f = await screen({ info: uri => uri.includes("/first.")
    ? new Promise(resolve => { first = resolve; }) : Promise.resolve({ exists: true }) });
  try {
    const older = f.button(0, "▶").props.onPress();
    await f.button(1, "▶").props.onPress();
    first({ exists: true });
    await older;
    assert.deepEqual(f.calls, [["play", "second", "file:///test/second.mp3"]]);
  } finally { await f.close(); }
});

test("deleting or leaving Downloads cancels pending playback preflight", async () => {
  for (const remove of [false, true]) {
    let finish;
    const f = await screen({ info: () => new Promise(resolve => { finish = resolve; }) });
    let closed = false;
    try {
      const pending = f.button(0, "▶").props.onPress();
      if (remove) await f.button(0, "Delete").props.onPress();
      else { await f.close(); closed = true; }
      finish({ exists: true });
      await pending;
      assert.ok(!f.calls.some(call => call[0] === "play"));
    } finally { if (!closed) await f.close(); }
  }
});

test("compact cards keep 72px artwork, real titles and deterministic date sorting without playback calls", async () => {
  const f = await screen({
    records: {
      recent: { episodeId: "recent", podcastId: "p", episodeTitle: "Recent", status: "done", audioUrl: "recent-url", podcastArtwork: "art", downloadedAt: 300 },
      legacy: { episodeId: "legacy", podcastId: "p", episodeTitle: "Legacy", status: "done", audioUrl: "legacy-url" },
      old: { episodeId: "old", podcastId: "p", episodeTitle: "Old", status: "done", audioUrl: "old-url", downloadedAt: 100 },
    },
    library: { p: { id: "p", title: "Real podcast", publisher: "Real author" } },
  });
  const order = () => f.rows().map(row => row.props.episodeId);
  const byId = id => f.renderer.root.findAllByType("Pressable").find(node => node.props.testID === id);
  try {
    assert.deepEqual(order(), ["old", "recent", "legacy"]);
    assert.equal(byId("downloads-sort"), undefined);
    await f.toggleControls();
    const artwork = f.renderer.root.findAllByType("View").find(node => node.props.testID === "download-artwork-recent");
    assert.equal(artwork.props.style.width, 72);
    assert.equal(artwork.props.style.height, 72);
    const card = f.renderer.root.findByType("FlatList").findAllByType("MetalSurface")[0];
    assert.equal(card.props.contentStyle.padding, 8);
    assert.equal(byId("download-play-old").props.size, 48);
    assert.ok(f.renderer.root.findAllByType("Text").some(node => node.children.join("").includes("Real podcast")));
    assert.ok(f.renderer.root.findAllByType("Text").some(node => node.children.join("").includes("Real author")));
    assert.equal(f.renderer.root.findAllByType("Text").some(node => node.props.testID === "downloads-undated-hint"), false);
    await act(async () => byId("downloads-sort").props.onPress());
    assert.deepEqual(order(), ["recent", "old", "legacy"]);
    assert.deepEqual(Object.keys(f.records), ["recent", "legacy", "old"]);
    assert.deepEqual(f.calls, []);
  } finally { await f.close(); }
});

test("group controls cycle podcast/publisher/off and never infer a missing publisher", async () => {
  const f = await screen({
    records: {
      first: { episodeId: "first", podcastId: "one", episodeTitle: "First", status: "done", audioUrl: "a", downloadedAt: 10 },
      second: { episodeId: "second", podcastId: "two", episodeTitle: "Second", status: "done", audioUrl: "b", downloadedAt: 20 },
      third: { episodeId: "third", podcastId: "three", episodeTitle: "Third", status: "done", audioUrl: "c", downloadedAt: 30 },
      fourth: { episodeId: "fourth", podcastId: "four", episodeTitle: "Fourth", status: "done", audioUrl: "d", downloadedAt: 40 },
    },
    library: {
      one: { title: "One", publisher: "Network" }, two: { title: "Two", publisher: "Network" },
      three: { title: "Three" }, four: { title: "Four" },
    },
  });
  const group = () => f.renderer.root.findAllByType("Pressable").find(node => node.props.testID === "downloads-group");
  const headings = () => f.renderer.root.findAllByType("HeadingRow").map(row => row.findAllByType("Text")[0].children.join(""));
  try {
    assert.deepEqual(headings(), []);
    await f.toggleControls();
    await act(async () => group().props.onPress());
    assert.deepEqual(headings(), ["One", "Two", "Three", "Four"]);
    await act(async () => group().props.onPress());
    assert.deepEqual(headings(), ["Network", "Three", "Four"]);
    assert.equal(f.renderer.root.findAllByType("Text").some(node => node.children.join("").includes("stay in separate groups")), false);
    await act(async () => group().props.onPress());
    assert.deepEqual(headings(), []);
    assert.deepEqual(f.calls, []);
  } finally { await f.close(); }
});

test("incomplete transfers show their own state and never gain a playback button or fabricated date", async () => {
  const f = await screen({ records: {
    transfer: { episodeId: "transfer", podcastId: "p", episodeTitle: "Transfer", status: "downloading", audioUrl: "url", progress: 0.42, requestedAt: 100 },
  } });
  try {
    assert.ok(f.renderer.root.findAllByType("Text").some(node => node.children.join("") === "Downloading 42%"));
    assert.equal(f.renderer.root.findAllByType("Pressable").some(node => node.props.testID === "download-play-transfer"), false);
    assert.equal(f.renderer.root.findAllByType("Text").some(node => node.props.testID === "downloads-undated-hint"), false);
    const bar = f.renderer.root.findAllByType("View").find(node => node.props.testID === "download-progress-transfer");
    assert.equal(bar.props.style.width, "42%");
    assert.deepEqual(f.calls, []);
  } finally { await f.close(); }
});

test("holding starts drag without playback, and dropping persists manual order", async () => {
 const f = await screen();
 try {
  const drag = f.renderer.root.findAllByType("Pressable").find(node => node.props.testID === "download-drag-first");
  await act(async () => drag.props.onLongPress());
  assert.deepEqual(f.calls, [["drag", "first"]]);
  const list = f.renderer.root.findByType("FlatList");
  await act(async () => list.props.onDragEnd({ data: [...list.props.data].reverse(), from: 0, to: 1 }));
  assert.deepEqual(f.rows().map(row => row.props.episodeId), ["second", "first"]);
  assert.deepEqual(f.saved.preferences.order, ["second", "first"]);
  assert.equal(f.saved.preferences.sort, "manual");
  assert.ok(!f.calls.some(call => call[0] === "play"));
 } finally { await f.close(); }
});
test("menu download mutations cancel an older file preflight", async () => {
 let finish;
 const f = await screen({ info: () => new Promise(resolve => { finish = resolve; }) });
 try {
  const pending = f.button(0, "▶").props.onPress();
  f.invalidate(); finish({ exists: true }); await pending;
  assert.deepEqual(f.calls, []);
 } finally { await f.close(); }
});

test("failed Downloads cards show an explanation and Retry without invoking playback",async()=>{
 for(const errorMessage of [undefined,"The audio server took too long to respond. Tap Retry."]) {
  const f=await screen({records:{failed:{episodeId:"failed",podcastId:"p",episodeTitle:"Failed",audioUrl:"url",status:"error",progress:0,errorMessage}}});
  try {
   const button=f.renderer.root.findAllByType("Pressable").find(n=>n.props.testID==="download-retry-failed");
   assert.ok(button);
   assert.ok(f.renderer.root.findAllByType("Text").some(n=>n.children.join("")===(errorMessage||"Tap Retry to try this episode again.")));
   await act(async()=>button.props.onPress());
   assert.deepEqual(f.calls,[["retry","failed"]]);
   assert.equal(f.renderer.root.findAllByType("Pressable").some(n=>n.props.testID==="download-play-failed"),false);
  }finally{await f.close();}
 }
});

test("quick card taps switch full episodes on the first tap and preserve current pause/resume controls",async()=>{
 for(const [player,expected] of [
  [{pin:{id:"pin"},episode:{id:"first"},playing:true},["play","first","file:///test/first.mp3"]],
  [{pin:null,episode:{id:"first"},playing:false},["resume"]],
  [{pin:null,episode:{id:"first"},playing:true},["pause"]],
 ]) {
  const f=await screen({player});
  try {
   const card=f.renderer.root.findAllByType("Pressable").find(n=>n.props.testID==="download-drag-first");
   await act(async()=>{card.props.onPressIn();card.props.onPress();await flush();});
   assert.deepEqual(f.calls,[expected]);
  }finally{await f.close();}
 }
});
test("long hold and drag suppress card playback, while a later independent tap still plays",async()=>{
 const f=await screen();
 try {
  const card=()=>f.renderer.root.findAllByType("Pressable").find(n=>n.props.testID==="download-drag-first");
  await act(async()=>{card().props.onPressIn();card().props.onLongPress();card().props.onPress();await flush();});
  assert.deepEqual(f.calls,[["drag","first"]]);
  await act(async()=>{card().props.onPressIn();card().props.onPress();await flush();});
  assert.deepEqual(f.calls,[["drag","first"],["play","first","file:///test/first.mp3"]]);
 }finally{await f.close();}
});
test("nested play and delete controls stop bubbling and invoke their action once",async()=>{
 for(const action of ["play","delete"]) {
  const f=await screen();let stopped=0;
  try {
   const button=action==="play"?f.button(0,"▶"):f.button(0,"Delete");
   await act(async()=>{await button.props.onPress({stopPropagation(){stopped++;}});await flush();});
   assert.equal(stopped,1);
   assert.equal(f.calls.filter(c=>c[0]===(action==="play"?"play":"delete")).length,1);
  }finally{await f.close();}
 }
});
test("download cards show cached publication date and total duration, excluding completion date and pin clip duration",async()=>{
 const f=await screen({records:{legacy:{episodeId:"legacy",podcastId:"p",episodeTitle:"Legacy",status:"done",audioUrl:"url",downloadedAt:123}},
  episodes:{p:[{id:"legacy",podcastId:"p",pubDate:"2026-01-29T12:00:00Z",duration:"01:24:00"}]},
  player:{pin:{id:"pin"},episode:{id:"legacy",podcastId:"p"},durationSeconds:11}});
 try {
  const text=f.renderer.root.findAllByType("Text").map(n=>n.children.join("")).join(" ");
  assert.ok(text.includes("1 hr 24 min"));assert.ok(text.includes("2026"));assert.ok(!text.includes("1970"));
  const card=f.renderer.root.findAllByType("Pressable").find(n=>n.props.testID==="download-drag-legacy");
  await act(async()=>{card.props.onPressIn();card.props.onPress();await flush();});
  assert.equal(f.calls[0][0],"play");
 }finally{await f.close();}
 const pin=await screen({records:{first:{episodeId:"first",podcastId:"p",episodeTitle:"First",status:"done",audioUrl:"url"}},player:{pin:{id:"pin"},episode:{id:"first",podcastId:"p"},durationSeconds:100}});
 try {assert.ok(!pin.renderer.root.findAllByType("Text").some(n=>n.children.join("").includes("1 min")));}finally{await pin.close();}
});


test("Downloads pauses polling and notifications hidden, then restores latest progress and metadata once", async t => {
  const clock = fakeClock(t);
  const options = {
    records: { first: { episodeId: "first", podcastId: "p", episodeTitle: "Before", status: "downloading", audioUrl: "url", progress: 0.1 } },
    library: { p: { id: "p", title: "Before podcast" } },
    episodes: { p: [] },
  };
  const f = await screen(options);
  const text = () => f.renderer.root.findAllByType("Text").map(node => node.children.join("")).join(" ");
  const progress = () => f.renderer.root.findAllByType("View").find(node => node.props.testID === "download-progress-first").props.style.width;
  try {
    assert.equal(clock.timers.size, 1);
    assert.equal([...clock.timers.values()][0].delay, 1000);
    const before = { ...f.reads };
    await act(async () => { f.visibility.set(false); await flush(); });
    assert.equal(clock.timers.size, 0);
    assert.equal(f.libraryListeners.size, 0);
    assert.equal(f.downloadListeners.size, 0);
    options.records.first = { ...options.records.first, episodeTitle: "After", progress: 0.7 };
    options.library.p = { id: "p", title: "After podcast" };
    await act(async () => { f.notifyDownloads(); f.notifyLibrary(); clock.tick(); await flush(); });
    assert.deepEqual(f.reads, before);
    assert.equal(progress(), "10%");
    assert.ok(text().includes("Before podcast"));
    await act(async () => { f.visibility.set(true); await flush(); });
    assert.deepEqual(f.reads, Object.fromEntries(Object.entries(before).map(([key, value]) => [key, value + 1])));
    assert.equal(progress(), "70%");
    assert.ok(text().includes("After podcast"));
    assert.equal(f.libraryListeners.size, 1);
    assert.equal(f.downloadListeners.size, 1);
    assert.equal(clock.timers.size, 1);
  } finally { await f.close(); }
  assert.equal(f.visibility.listeners, 0);
  assert.equal(clock.timers.size, 0);
});

test("Downloads rejects metadata that finishes after hide even when the app has resumed", async t => {
  fakeClock(t);
  const pending = [];
  let slow = false;
  const f = await screen({
    libraryRead: () => slow ? new Promise(resolve => pending.push(resolve)) : { p: { id: "p", title: "Initial podcast" } },
  });
  const text = () => f.renderer.root.findAllByType("Text").map(node => node.children.join("")).join(" ");
  try {
    slow = true;
    await act(async () => { f.notifyLibrary(); await flush(); });
    assert.equal(pending.length, 1);
    await act(async () => { f.visibility.set(false); f.visibility.set(true); await flush(); });
    assert.equal(pending.length, 1);
    await act(async () => { pending.shift()({ p: { id: "p", title: "Stale podcast" } }); await flush(); });
    assert.equal(pending.length, 1);
    assert.ok(text().includes("Initial podcast"));
    assert.ok(!text().includes("Stale podcast"));
    await act(async () => { pending.shift()({ p: { id: "p", title: "Latest podcast" } }); await flush(); });
    assert.ok(text().includes("Latest podcast"));
  } finally { await f.close(); }
});
