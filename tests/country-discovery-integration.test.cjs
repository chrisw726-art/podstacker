const { test } = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { create, act } = require("react-test-renderer");
const load = require("./load-typescript.cjs");

global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise(setImmediate);
const clone = value => JSON.parse(JSON.stringify(value));

const preview = {
  id: "apple:123", title: "Sport aus Deutschland", publisher: "Verlag",
  artworkUrl: "https://art.example.de/show.jpg", feedUrl: "https://feeds.example.de/sport.xml",
  description: "Ein Podcast über Sport", language: "de", source: "apple", addedAt: 1,
};
const episode = {
  id: "apple:123:spiel", podcastId: preview.id, title: "Das Spiel", audioUrl: "https://audio.example.de/spiel.mp3",
  pubDate: "2026-11-09T10:00:00Z", durationSeconds: 1200,
};

function fixture(existing, discovery = "country", origin) {
  const navigations = [];
  let pan;
  const data = { library: existing ?? {}, episodes: {}, pins: { keep: [{ id: "pin" }] }, downloads: { keep: { status: "done" } } };
  const writes = [];
  const downloadCalls = [];
  const alerts = [];
  const feedCalls = [];
  const storage = {
    KEYS: { LIBRARY: "library", EPISODES: "episodes", PINS: "pins" },
    readJson: async (key, fallback) => clone(data[key] ?? fallback),
    writeJson: async (key, value) => { data[key] = clone(value); writes.push(key); },
  };
  const rss = {
    fetchEpisodesFromFeed: async (id, feed, signal) => {
      feedCalls.push({ id, feed, signal });
      return [{ ...episode, id: id + ":spiel", podcastId: id }];
    },
  };
  const downloads = {
    getAllDownloads: () => data.downloads, subscribeDownloads: () => () => {},
    enqueueDownload: async (...args) => { downloadCalls.push(args); },
    getPlaybackUri: (_id, uri) => uri,
  };
  const library = load("src/state/library.ts", { "../lib/storage": storage, "../lib/rss": rss, "./downloads": downloads, "./pinStore": {} });
  const previews = load("src/state/podcastPreview.ts");
  previews.rememberPodcastPreview(preview);
  const polling = load("src/lib/foregroundPolling.ts", {
    "./appVisibility": { appVisibility: { getSnapshot: () => true, subscribe: () => () => {} } },
  });
  const Screen = load("app/podcast/[podcastId]/index.tsx", {
    "react-native": {
      PanResponder: {create(config) {pan=config; return {panHandlers:{onTestBackSwipe:config.onPanResponderRelease}};}},
      View: "View", Text: "Text", Image: "Image", Pressable: "Pressable", Alert: { alert: (...args) => alerts.push(args) },
      FlatList: props => React.createElement("List", null, props.data.map(item => React.createElement("Row", { key: item.id }, props.renderItem({ item })))),
    },
    "expo-router": { useLocalSearchParams: () => ({ podcastId: encodeURIComponent(preview.id), discovery, origin }), useRouter: () => ({ back() {navigations.push("back");}, dismissTo(route) {navigations.push(route);} }) },
    "../../../src/lib/podcastGestures": load("src/lib/podcastGestures.ts"),
    "../../../src/lib/foregroundPolling": polling,
    "../../../src/theme/ThemeProvider": { useTheme: () => ({}) },
    "../../../src/lib/storage": storage,
    "../../../src/lib/rss": rss,
    "../../../src/state/library": library,
    "../../../src/state/podcastPreview": previews,
    "../../../src/state/downloads": downloads,
    "../../../src/state/player": { usePlayer: () => ({ play() {} }) },
    "../../../src/components/Metal": {
      MetalSurface: props => React.createElement("Surface", props, props.children),
      MetalButton: props => React.createElement("Pressable", props, React.createElement("Text", null, props.label)),
      MetalPlayButton: props => React.createElement("Pressable", props),
    },
  }).default;
  return { data, writes, downloadCalls, alerts, feedCalls, Screen, library, navigations, pan:()=>pan };
}

test("country results open existing details and download without subscribing, then Subscribe saves the show and episodes to the shared Library", async () => {
  const f = fixture();
  let renderer;
  try {
    await act(async () => { renderer = create(React.createElement(f.Screen)); await flush(); });
    const button = id => renderer.root.findAllByType("Pressable").find(node => node.props.testID === id);
    assert.equal(f.feedCalls.length, 1);
    assert.equal(f.feedCalls[0].id, preview.id);
    assert.equal(f.feedCalls[0].feed, preview.feedUrl);
    assert.ok(f.feedCalls[0].signal instanceof AbortSignal);
    assert.deepEqual(f.writes, []);

    await act(async () => { button("episode-download-" + episode.id).props.onPress({ stopPropagation() {} }); await flush(); });
    assert.deepEqual(f.downloadCalls[0], [preview.id, episode, preview.artworkUrl, preview]);
    assert.deepEqual(f.data.library, {});

    await act(async () => { await button("podcast-subscribe").props.onPress(); });
    assert.deepEqual(f.writes, ["episodes", "library"]);
    const saved = (await f.library.getLibrary())[preview.id];
    for (const key of ["id", "title", "publisher", "artworkUrl", "feedUrl", "description", "language", "source"]) {
      assert.equal(saved[key], preview[key]);
    }
    assert.deepEqual(await f.library.getEpisodesForPodcast(preview.id), [episode]);
    assert.equal(button("podcast-subscribe"), undefined);
    assert.ok(renderer.root.findAllByType("Text").some(node => node.props.testID === "podcast-subscribed"));
    assert.ok(!renderer.root.findAllByType("Pressable").some(node => node.props.accessibilityLabel === "Remove subscription"));
    assert.deepEqual(f.data.pins, { keep: [{ id: "pin" }] });
    assert.deepEqual(f.data.downloads, { keep: { status: "done" } });
    assert.deepEqual(f.alerts, []);
  } finally {
    if (renderer) await act(async () => renderer.unmount());
  }
});

test("country subscriptions recognize the same RSS feed under another directory ID", async () => {
  const existing = { ...preview, id: "index:567", source: "podcastindex", feedUrl: preview.feedUrl.replace("https:", "http:"), autoDownload: true };
  const f = fixture({ [existing.id]: existing });
  const saved = await f.library.addToLibrary(preview, { matchFeed: true, episodes: [episode] });
  assert.equal(saved.id, existing.id);
  assert.deepEqual(f.data.library, { [existing.id]: existing });
  assert.deepEqual(f.writes, []);
});

test("parallel discovery subscriptions use one saved record and keep an unrelated subscription", async () => {
  const keep = { ...preview, id: "apple:keep", feedUrl: "https://feeds.example.de/keep.xml" };
  const f = fixture({ [keep.id]: keep });
  const first = f.library.addToLibrary(preview, { matchFeed: true, episodes: [episode] });
  const second = f.library.addToLibrary({ ...preview, id: "apple:other" }, { matchFeed: true });
  const results = await Promise.all([first, second]);
  assert.deepEqual(results.map(item => item.id), [preview.id, preview.id]);
  assert.deepEqual(Object.keys(f.data.library), [keep.id, preview.id]);
  assert.deepEqual(f.data.episodes[preview.id], [episode]);
});

test("Local discovery reuses preview, subscription, and download without changing unrelated saved data", async () => {
  const f=fixture(undefined,"local"); let renderer;
  try {
    await act(async()=>{renderer=create(React.createElement(f.Screen));await flush();});
    assert.equal(f.feedCalls.length,1);assert.deepEqual(f.writes,[]);
    const button=id=>renderer.root.findAllByType("Pressable").find(n=>n.props.testID===id);
    await act(async()=>{button("episode-download-"+episode.id).props.onPress({stopPropagation(){}});await flush();});
    assert.deepEqual(f.downloadCalls[0],[preview.id,episode,preview.artworkUrl,preview]);
    await act(async()=>button("podcast-subscribe").props.onPress());
    assert.equal((await f.library.getLibrary())[preview.id].feedUrl,preview.feedUrl);
    assert.deepEqual(f.data.pins,{keep:[{id:"pin"}]});
    assert.deepEqual(f.data.downloads,{keep:{status:"done"}});
    const back=renderer.root.findAllByType("Pressable").find(n=>n.props.label==="Back");
    await act(async()=>back.props.onPress());assert.deepEqual(f.navigations,["back"]);
  }finally{if(renderer)await act(async()=>renderer.unmount());}
});

test("Library podcast header accepts only deliberate right swipes and returns to Library", async () => {
  const f=fixture({[preview.id]:preview},undefined,"library"); let renderer;
  try {
    await act(async()=>{renderer=create(React.createElement(f.Screen));await flush();});
    assert.equal(f.pan().onStartShouldSetPanResponder(),false);
    assert.equal(f.pan().onMoveShouldSetPanResponderCapture(null,{dx:8,dy:0}),false);
    assert.equal(f.pan().onMoveShouldSetPanResponderCapture(null,{dx:70,dy:100}),false);
    assert.equal(f.pan().onMoveShouldSetPanResponderCapture(null,{dx:-80,dy:0}),false);
    assert.equal(f.pan().onMoveShouldSetPanResponderCapture(null,{dx:70,dy:5}),true);
    f.pan().onPanResponderRelease(null,{dx:20,dy:0,vx:0});assert.deepEqual(f.navigations,[]);
    f.pan().onPanResponderRelease(null,{dx:70,dy:5,vx:0.2});assert.deepEqual(f.navigations,["/library"]);
    assert.ok(!renderer.root.findAllByType("Pressable").some(n=>n.props.label==="Remove"));
    assert.deepEqual(f.writes,[]);
  }finally{if(renderer)await act(async()=>renderer.unmount());}
});
