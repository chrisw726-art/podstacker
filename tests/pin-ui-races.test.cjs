const { test } = require("node:test"), assert = require("node:assert/strict"), React = require("react");
const { create, act } = require("react-test-renderer"), load = require("./load-typescript.cjs");
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise(setImmediate);
const theme = { textPrimary: "#fff", textSecondary: "#bbb", textTertiary: "#888", brandPrimary: "#0ab", surfaceVariant: "#123", divider: "#456", error: "#f55" };
const presentation = load("src/lib/pinStoragePresentation.ts");
const foreground = load("src/lib/foregroundPolling.ts", { "./appVisibility": { appVisibility: { getSnapshot: () => true, subscribe: () => () => {} } } });
const native = { View: "View", Text: "Text", Pressable: "Pressable", Image: "Image", ScrollView: "ScrollView", Modal: () => null, TextInput: "TextInput" };
const metal = { MetalSurface: props => React.createElement("Surface", props, props.children), MetalButton: props => React.createElement("Button", props, props.label), MetalPlayButton: props => React.createElement("Play", props) };
const pin = { id: "a", podcastId: "p", episodeId: "e", createdAt: 1, positionSeconds: 4925, endSeconds: 5202, title: "Captured moment", note: "Keep this note", episodeTitle: "Episode", audioUrl: "https://audio.test/e" };

test("Archive Pin playback passes the latest independent Pin record with its zero-based file, after conversion without a row refresh", async () => {
  let savedPin = { ...pin };
  const calls = [], record = { episodeId: "e", podcastId: "p", episodeTitle: "Episode", audioUrl: "https://audio.test/e", status: "done", archivedAt: 123, durationSeconds: 9000 };
  const Screen = load("app/pin-archive.tsx", {
    "react-native": { ...native, Alert: { alert() {} }, FlatList: props => React.createElement("List", null, props.data.map(item => React.createElement("Row", { key: item.record.episodeId }, props.renderItem({ item })))) },
    "expo-file-system/legacy": { getInfoAsync: async () => ({ exists: true, size: 1000 }) },
    "expo-router": { useRouter: () => ({ back() {} }) }, "@expo/vector-icons": { Ionicons: "Icon" },
    "../src/components/SharePinSheet": { useSharePin: () => ({ openSharePin: value => calls.push(["sharePin", value]) }) },
    "../src/components/Metal": metal, "../src/theme/ThemeProvider": { useTheme: () => theme },
    "../src/components/EpisodeDeletionDialog": { useEpisodeDeletion: () => ({ requestDeleteEpisodes: async () => {} }) },
    "../src/state/player": { usePlayer: () => ({ pin: null, episode: null, playing: false, setPinQueue: queue => calls.push(["queue", queue]), playPin: async (...args) => calls.push(["playPin", args]) }) },
    "../src/state/downloads": { getArchivedDownloads: () => [record], getPlaybackUri: () => "file:///episode", restoreArchivedDownload: async () => {} },
    "../src/state/pinStore": { getAllPins: async () => ({ p: [savedPin] }) },
    "../src/lib/storage": { KEYS: { LIBRARY: "library", PLAYBACK: "playback", EPISODES: "episodes" }, readJson: async () => ({}) },
    "../src/lib/pinStorage": { getAudioStorageSummary: async () => ({ archiveBytes: 1000 }), isIndependentClipExtractionSupported: () => true, convertPinsToIndependent: async () => {}, resolvePinSource: async value => ({ uri: value.independentAudio?.uri || "file:///episode", status: value.independentAudio ? "independent" : "archived", sizeBytes: 1000 }) },
    "../src/lib/pinStoragePresentation": presentation, "../src/lib/downloadPresentation": load("src/lib/downloadPresentation.ts"), "../src/lib/pinStorageUpdates": { subscribePinStorageUpdates: () => () => {} }, "../src/lib/foregroundPolling": foreground,
  }).default;
  let r;
  try {
    await act(async () => { r = create(React.createElement(Screen)); await flush(); });
    await act(async () => r.root.findAllByType("Button").find(n => n.props.label === "View Pins").props.onPress());
    await act(async () => r.root.findAllByType("Button").find(node => node.props.testID === "archive-share-pin-a").props.onPress());
    assert.deepEqual(calls, [["sharePin", savedPin]]);
    // The rendered row intentionally retains its old linked Pin object.
    savedPin = { ...savedPin, independentAudio: { uri: "file:///own-clip.m4a", durationSeconds: 277, sizeBytes: 2000, createdAt: 456 } };
    await act(async () => { r.root.findAllByType("Play").find(n => n.props.size === 44).props.onPress(); await flush(); });
    const args = calls.find(call => call[0] === "playPin")[1];
    assert.equal(args[2], "file:///own-clip.m4a");
    assert.equal(args[3].independentAudio.uri, args[2]);
    assert.equal(args[3].independentAudio.durationSeconds, 277);
    assert.equal(args[3].positionSeconds, 4925); assert.equal(args[3].endSeconds, 5202);
    assert.equal(args[3].note, pin.note); assert.equal(args[3].id, pin.id);
  } finally { if (r) await act(async () => r.unmount()); }
});

for (const [initialPin, currentPin, shouldRelease] of [["a", "other", false], ["other", "a", true]]) {
  test("Pin deletion confirmation reads the current player after playback changes from " + initialPin + " to " + currentPin, async () => {
    let storedPins = [{ ...pin, independentAudio: { uri: "file:///own-clip.m4a", durationSeconds: 277, sizeBytes: 2000, createdAt: 1 } }], prompts = [], calls = [];
    const state = id => ({ pin: { id }, episode: { id: "e" }, playing: true, positionSeconds: 10, durationSeconds: 277, release: async () => calls.push("release-" + id) });
    let player = state(initialPin);
    const Screen = load("app/(tabs)/pins.tsx", {
      "react-native": { ...native, Alert: { alert: (title, message, buttons) => prompts.push({ title, buttons }) }, Platform: { OS: "android" }, UIManager: {}, LayoutAnimation: { configureNext() {}, Presets: { easeInEaseOut: {} } }, FlatList: props => React.createElement("List", null, props.data.map(item => React.createElement("Row", { key: item.pin.id }, props.renderItem({ item })))) },
      "expo-router": { useRouter: () => ({ push() {} }) }, "../../src/components/SharePinSheet": { useSharePin: () => ({ openSharePin() {} }) },
    "../../src/components/Metal": metal, "../../src/theme/ThemeProvider": { useTheme: () => theme }, "@expo/vector-icons": { Ionicons: "Icon" },
      "../../src/state/player": { usePlayer: () => player }, "../../src/state/pins": { usePins: () => ({ dismissPending() {} }) },
      "../../src/state/library": { getLibrary: async () => ({}), getEpisodesForPodcast: async () => [], removePin: async () => { calls.push("remove"); storedPins = []; } },
      "../../src/state/pinStore": { getAllPins: async () => ({ p: storedPins }), updatePin: async () => {} },
      "../../src/state/downloads": { enqueueDownload: async () => {}, getDownload: () => undefined, repairDownload: async () => {} },
      "../../src/lib/storage": { readJson: async () => ({}) }, "../../src/lib/pinPresentation": load("src/lib/pinPresentation.ts"), "../../src/lib/pinStoragePresentation": presentation,
      "../../src/lib/pinStorageUpdates": { subscribePinStorageUpdates: () => () => {} }, "../../src/lib/foregroundPolling": foreground,
      "../../src/lib/pinStorage": { resolvePinSource: async value => ({ uri: value.independentAudio.uri, status: "independent", sizeBytes: 2000 }), isIndependentClipExtractionSupported: () => true, convertPinsToIndependent: async () => {}, cancelPinConversion() {}, getPinConversionState: () => null, subscribePinConversion: () => () => {} },
      "react-native-gesture-handler/Swipeable": { default: props => React.createElement("Swipeable", null, props.children) }, "react-native-gesture-handler": { GestureHandlerRootView: "Root" },
    }).default;
    let r;
    try {
      await act(async () => { r = create(React.createElement(Screen)); await flush(); });
      await act(async () => r.root.findAllByType("Pressable").find(n => n.props.hitSlop === 6).props.onPress());
      await act(async () => r.root.findAllByType("Button").find(n => n.props.label === "Delete Pin").props.onPress());
      assert.equal(prompts[0].title, "Delete Pin?"); assert.deepEqual(calls, []);
      player = state(currentPin); // A new context snapshot; the Alert still owns its original callback.
      await act(async () => r.update(React.createElement(Screen)));
      await act(async () => { prompts[0].buttons.find(button => button.text === "Delete Pin").onPress(); await flush(); });
      assert.deepEqual(calls, shouldRelease ? ["release-a", "remove"] : ["remove"]);
    } finally { if (r) await act(async () => r.unmount()); }
  });
}

function delayedLookupFixture(kind) {
  const calls = [], record = { episodeId: "e", podcastId: "p", episodeTitle: "Episode", audioUrl: pin.audioUrl, status: "done", archivedAt: 123 };
  let player = { episode: { id: "current-episode" }, pin: null, playing: true, positionSeconds: 0, durationSeconds: 100,
    setPinQueue: () => calls.push("queue"), playPin: async () => calls.push("play") };
  let holding = false, release;
  const prefix = kind === "pins" ? "../../src/" : "../src/";
  const mocks = {
    "react-native": { ...native, Alert: { alert() {} }, Platform: { OS: "android" }, UIManager: {}, LayoutAnimation: { configureNext() {}, Presets: { easeInEaseOut: {} } },
      FlatList: props => React.createElement("List", null, props.data.map(item => React.createElement("Row", { key: item.pin?.id || item.record.episodeId }, props.renderItem({ item })))) },
    "expo-file-system/legacy": { getInfoAsync: async () => ({ exists: true, size: 1000 }) }, "expo-router": { useRouter: () => ({ push() {}, back() {} }) }, "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native-gesture-handler/Swipeable": { default: props => React.createElement("Swipeable", null, props.children) }, "react-native-gesture-handler": { GestureHandlerRootView: "Root" },
  };
  mocks[prefix + "components/SharePinSheet"] = { useSharePin: () => ({ openSharePin() {} }) };
  mocks[prefix + "components/Metal"] = metal;
  mocks[prefix + "theme/ThemeProvider"] = { useTheme: () => theme };
  mocks[prefix + "components/EpisodeDeletionDialog"] = { useEpisodeDeletion: () => ({ requestDeleteEpisodes: async () => {} }) };
  mocks[prefix + "state/player"] = { usePlayer: () => player };
  mocks[prefix + "state/pins"] = { usePins: () => ({ dismissPending() {} }) };
  mocks[prefix + "state/pinStore"] = { getAllPins: async () => ({ p: [{ ...pin }] }), updatePin: async () => {} };
  mocks[prefix + "state/library"] = { getLibrary: async () => ({}), getEpisodesForPodcast: async () => [], removePin: async () => {} };
  mocks[prefix + "state/downloads"] = { getArchivedDownloads: () => [record], getPlaybackUri: () => "file:///episode", restoreArchivedDownload: async () => {}, enqueueDownload: async () => {}, getDownload: () => undefined, repairDownload: async () => {} };
  mocks[prefix + "lib/storage"] = { KEYS: { LIBRARY: "library", PLAYBACK: "playback", EPISODES: "episodes" }, readJson: async () => ({}) };
  mocks[prefix + "lib/pinStorage"] = { getAudioStorageSummary: async () => ({ archiveBytes: 1000 }), isIndependentClipExtractionSupported: () => true, convertPinsToIndependent: async () => {}, cancelPinConversion() {}, getPinConversionState: () => null, subscribePinConversion: () => () => {},
    resolvePinSource: async () => { const source = { uri: "file:///episode", status: kind === "pins" ? "reference" : "archived", sizeBytes: 1000 }; return holding ? new Promise(done => { release = () => done(source); }) : source; } };
  mocks[prefix + "lib/pinStoragePresentation"] = presentation;
  mocks[prefix + "lib/pinPresentation"] = load("src/lib/pinPresentation.ts");
  mocks[prefix + "lib/downloadPresentation"] = load("src/lib/downloadPresentation.ts");
  mocks[prefix + "lib/pinStorageUpdates"] = { subscribePinStorageUpdates: () => () => {} };
  mocks[prefix + "lib/foregroundPolling"] = foreground;
  return { Screen: load(kind === "pins" ? "app/(tabs)/pins.tsx" : "app/pin-archive.tsx", mocks).default, calls,
    hold() { holding = true; }, release() { assert.equal(typeof release, "function"); holding = false; release(); },
    steer(action) { player = { ...player, ...(action === "pause" ? { playing: false } : { episode: { id: "newer-episode" } }) }; },
  };
}
for (const [kind, action] of [["archive", "pause"], ["archive", "switch"], ["archive", "unmount"], ["pins", "pause"]]) {
  test(kind + " delayed Pin source resolution does not override " + action, async () => {
    const f = delayedLookupFixture(kind); let r;
    try {
      await act(async () => { r = create(React.createElement(f.Screen)); await flush(); });
      if (kind === "archive") await act(async () => r.root.findAllByType("Button").find(n => n.props.label === "View Pins").props.onPress());
      f.hold();
      await act(async () => { r.root.findAllByType("Play").find(n => n.props.size === (kind === "archive" ? 44 : 48)).props.onPress(); await flush(); });
      if (action === "unmount") { await act(async () => r.unmount()); r = null; }
      else { f.steer(action); await act(async () => r.update(React.createElement(f.Screen))); }
      await act(async () => { f.release(); await flush(); });
      assert.deepEqual(f.calls, []);
    } finally { if (r) await act(async () => r.unmount()); }
  });
}
