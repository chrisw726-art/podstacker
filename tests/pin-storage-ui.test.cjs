const { test } = require("node:test"), assert = require("node:assert/strict"), React = require("react");
const { create, act } = require("react-test-renderer"), load = require("./load-typescript.cjs");
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise(setImmediate);
const theme = { textPrimary: "#fff", textSecondary: "#bbb", textTertiary: "#888", brandPrimary: "#0ab", surfaceVariant: "#123", divider: "#456", error: "#f55" };
const presentation = load("src/lib/pinStoragePresentation.ts");
const native = { View: "View", Text: "Text", Pressable: "Pressable", Image: "Image", ScrollView: "ScrollView", Modal: "Modal", Alert: { alert() {} } };
const metal = { MetalSurface: props => React.createElement("Surface", props, props.children), MetalButton: props => React.createElement("Button", props, props.label) };
const plan = { episodeIds: ["e"], episodes: [{ record: { episodeId: "e", episodeTitle: "Episode", podcastTitle: "Podcast", podcastId: "p" }, uri: "file:///episode", sizeBytes: 1000000 }], dependentPins: [{ id: "pin", podcastId: "p", episodeId: "e" }], independentPins: [{ id: "saved" }], totalBytes: 1000000, availableBytes: 9000000, estimatedClipBytes: 100000, extractionSupported: true };
function deletionFixture(execute = async () => {}) {
  const calls = [], alerts = [], module = load("src/components/EpisodeDeletionDialog.tsx", {
    "react-native": { ...native, Alert: { alert: (...args) => alerts.push(args) } },
    "@expo/vector-icons": { Ionicons: "Icon" }, "./Metal": metal,
    "../theme/ThemeProvider": { useTheme: () => theme },
    "../lib/episodeDeletion": { inspectEpisodeDeletion: async ids => { calls.push(["inspect", ids]); return plan; }, cancelEpisodeDeletion: () => calls.push(["cancel"]), executeEpisodeDeletion: async (...args) => { calls.push(["execute", args[1]]); return execute(...args); } },
    "../lib/pinStorage": { cancelPinConversion: () => calls.push(["cancel"]), recoverPinStorage: async () => calls.push(["recover"]) },
    "../lib/pinStoragePresentation": presentation,
  });
  return { ...module, calls, alerts };
}
test("deletion dialog consolidates dependent Pins and Cancel performs no storage operation", async () => {
  const f = deletionFixture(); let closed = 0, r;
  try {
    await act(async () => { r = create(React.createElement(f.EpisodeDeletionDialog, { plan, onClose: () => closed++ })); });
    const text = r.root.findAllByType("Text").map(n => n.children.join("")).join(" ");
    assert.match(text, /1 dependent Pin/); assert.match(text, /independent Pin keeps/); assert.match(text, /Estimated savings/);
    assert.ok(r.root.findByProps({ testID: "delete-save-clips" }));
    await act(async () => r.root.findByProps({ testID: "cancel-delete-episodes" }).props.onPress());
    assert.equal(closed, 1); assert.deepEqual(f.calls, []);
  } finally { if (r) await act(async () => r.unmount()); }
});
test("permanent episode deletion requires a separate final confirmation and retains independent clips in its explanation", async () => {
  const f = deletionFixture(); let r;
  try {
    await act(async () => { r = create(React.createElement(f.EpisodeDeletionDialog, { plan, onClose() {} })); });
    await act(async () => r.root.findByProps({ testID: "delete-dependent-pins" }).props.onPress());
    assert.deepEqual(f.calls, []);
    const confirm = r.root.findByProps({ testID: "confirm-delete-episodes" });
    assert.match(confirm.props.label, /1 Pin/);
    await act(async () => { confirm.props.onPress(); await flush(); });
    assert.deepEqual(f.calls, [["execute", "delete"]]);
  } finally { if (r) await act(async () => r.unmount()); }
});
test("failed clip saving stays in the dialog with retry and archive choices; duplicate taps do not duplicate conversion", async () => {
  let reject, executions = 0;
  const f = deletionFixture(async () => { executions++; return new Promise((_resolve, fail) => { reject = fail; }); }); let r;
  try {
    await act(async () => { r = create(React.createElement(f.EpisodeDeletionDialog, { plan, onClose() { throw Error("should stay open"); } })); });
    const save = r.root.findByProps({ testID: "delete-save-clips" });
    await act(async () => { save.props.onPress(); save.props.onPress(); });
    assert.equal(executions, 1);
    await act(async () => { reject(Error("No storage available. Original episode kept.")); await flush(); });
    assert.match(r.root.findAllByType("Text").map(n => n.children.join("")).join(" "), /Original episode kept/);
    assert.equal(r.root.findByProps({ testID: "delete-archive" }).props.disabled, false);
  } finally { if (r) await act(async () => r.unmount()); }
});
test("archive is offered when the native extractor is unavailable and save-clips is not falsely enabled", async () => {
  const f = deletionFixture(); let r;
  try {
    await act(async () => { r = create(React.createElement(f.EpisodeDeletionDialog, { plan: { ...plan, extractionSupported: false }, onClose() {} })); });
    assert.equal(r.root.findAllByProps({ testID: "delete-save-clips" }).length, 0);
    await act(async () => { r.root.findByProps({ testID: "delete-archive" }).props.onPress(); await flush(); });
    assert.deepEqual(f.calls, [["execute", "archive"]]);
  } finally { if (r) await act(async () => r.unmount()); }
});
test("deletion provider recovers conversion journals and opens one consolidated plan without deleting on Cancel", async () => {
  const f = deletionFixture(); let api, r, completed = false;
  function Consumer() { api = f.useEpisodeDeletion(); return React.createElement("Consumer"); }
  try {
    await act(async () => { r = create(React.createElement(f.EpisodeDeletionProvider, null, React.createElement(Consumer))); await flush(); });
    let pending;
    await act(async () => { pending = api.requestDeleteEpisodes(["e", "e"]); pending.then(() => { completed = true; }); await flush(); });
    assert.deepEqual(f.calls, [["recover"], ["inspect", ["e"]]]); assert.equal(completed, false);
    await act(async () => { r.root.findByProps({ testID: "cancel-delete-episodes" }).props.onPress(); await pending; });
    assert.equal(completed, true); assert.ok(!f.calls.some(c => c[0] === "execute"));
  } finally { if (r) await act(async () => r.unmount()); }
});
test("Pin storage formatting distinguishes unavailable sizes and preserves original hour timestamps", () => {
  assert.equal(presentation.formatAudioBytes(undefined), "Size unavailable");
  assert.equal(presentation.formatAudioBytes(NaN), "Size unavailable");
  assert.equal(presentation.formatAudioBytes(0), "0 B");
  assert.equal(presentation.formatAudioBytes(1024 * 1024), "1.0 MB");
  assert.equal(presentation.formatPinTime(4925), "1:22:05");
  assert.equal(presentation.pinClipLength({ positionSeconds: 4925, endSeconds: 5202 }), 277);
});

test("storage subscriptions ignore per-byte transfer progress and notify on archive, Pins and Library changes", () => {
  let records = { e: { episodeId: "e", podcastId: "p", status: "downloading", progress: .1 } }, downloaded, pinned, library, events = 0, cleaned = 0;
  const api = load("src/lib/pinStorageUpdates.ts", {
    "../state/downloads": { getStoredDownloads: () => records, subscribeDownloads: fn => { downloaded = fn; return () => cleaned++; } },
    "../state/pinStore": { subscribePins: fn => { pinned = fn; return () => cleaned++; } },
    "../state/library": { subscribeLibrary: fn => { library = fn; return () => cleaned++; } },
  });
  const unsubscribe = api.subscribePinStorageUpdates(() => events++);
  records.e.progress = .8; downloaded(); assert.equal(events, 0);
  records.e.status = "done"; downloaded(); assert.equal(events, 1);
  records.e.archivedAt = 1234; downloaded(); assert.equal(events, 2);
  pinned(); library(); assert.equal(events, 4);
  unsubscribe(); assert.equal(cleaned, 3);
});

test("all Pin storage states keep fixed-size recovery controls and revalidate queued source metadata", async () => {
  const pins = ["reference", "archived", "independent", "missing"].map((status, i) => ({ id: status, podcastId: "p", episodeId: "e" + i, createdAt: 100 - i, positionSeconds: 4925, endSeconds: 5202, title: "Moment", note: "Saved note", episodeTitle: "Episode", audioUrl: "https://audio.test/" + i, ...(status === "independent" ? { independentAudio: { uri: "file:///clip", durationSeconds: 277, sizeBytes: 5000, createdAt: 200 } } : {}) }));
  const sharedPins = [];
  const commands = [], player = { pin: null, playing: false, durationSeconds: 0, positionSeconds: 0, setPinQueue: queue => commands.push(["queue", queue]), playPin: (...args) => commands.push(["playPin", args]), pause: async () => {}, resume: async () => {}, release: async () => {} };
  const Screen = load("app/(tabs)/pins.tsx", {
    "react-native": { ...native, TextInput: "TextInput", Modal: () => null, Platform: { OS: "android" }, UIManager: {}, LayoutAnimation: { configureNext() {}, Presets: { easeInEaseOut: {} } }, FlatList: props => React.createElement("List", null, props.data.map(item => React.createElement("Row", { key: item.pin.id }, props.renderItem({ item })))) },
    "expo-router": { useRouter: () => ({ push() {} }) },
    "../../src/components/SharePinSheet": { useSharePin: () => ({ openSharePin: value => sharedPins.push(value) }) },
    "../../src/components/Metal": { ...metal, MetalPlayButton: props => React.createElement("Play", props) },
    "../../src/theme/ThemeProvider": { useTheme: () => theme }, "@expo/vector-icons": { Ionicons: "Icon" },
    "../../src/state/player": { usePlayer: () => player }, "../../src/state/pins": { usePins: () => ({ dismissPending() {} }) },
    "../../src/state/library": { getEpisodesForPodcast: async () => [], getLibrary: async () => ({}), removePin: async () => {} },
    "../../src/state/pinStore": { getAllPins: async () => ({ p: pins }), updatePin: async () => {} },
    "../../src/state/downloads": { enqueueDownload: async () => {}, getDownload: () => undefined, repairDownload: async () => {} },
    "../../src/lib/storage": { readJson: async () => ({}) },
    "../../src/lib/pinPresentation": load("src/lib/pinPresentation.ts"), "../../src/lib/pinStoragePresentation": presentation,
    "../../src/lib/pinStorageUpdates": { subscribePinStorageUpdates: () => () => {} },
    "../../src/lib/foregroundPolling": load("src/lib/foregroundPolling.ts", { "./appVisibility": { appVisibility: { getSnapshot: () => true, subscribe: () => () => {} } } }),
    "../../src/lib/pinStorage": { resolvePinSource: async pin => ({ uri: pin.id === "missing" ? null : pin.independentAudio?.uri || "file:///" + pin.episodeId, status: pin.id, sizeBytes: 5000 }), isIndependentClipExtractionSupported: () => true, convertPinsToIndependent: async () => {}, cancelPinConversion() {}, getPinConversionState: () => null, subscribePinConversion: () => () => {} },
    "react-native-gesture-handler/Swipeable": { default: props => React.createElement("Swipeable", null, props.children) }, "react-native-gesture-handler": { GestureHandlerRootView: "Root" },
  }).default;
  let r;
  try {
    await act(async () => { r = create(React.createElement(Screen)); await flush(); });
    const rows = r.root.findAllByType("Row"); assert.equal(rows.length, 4);
    for (let i = 0; i < rows.length; i++) {
      assert.equal(rows[i].findByProps({ testID: "pin-card-top" }).props.style.minHeight, 92);
      assert.ok(rows[i].findAllByType("Text").some(n => n.children.join("") === presentation.pinStorageLabels[pins[i].id]));
      assert.ok(rows[i].findAllByType("Text").some(n => n.children.join("") === "Saved note"));
    }
    await act(async () => rows[3].findAllByType("Pressable").find(node => node.props.hitSlop === 6).props.onPress());
    await act(async () => r.root.findAllByType("Button").find(node => node.props.testID === "pin-share-missing").props.onPress());
    assert.deepEqual(sharedPins, [pins[3]]); assert.deepEqual(commands, []);
    const recovery = rows[3].findByProps({ testID: "pin-recover-audio" });
    assert.equal(recovery.props.style.width, 48); assert.equal(recovery.props.style.height, 48); assert.equal(recovery.props.style.flexGrow, 0);
    await act(async () => { rows[2].findByType("Play").props.onPress(); await flush(); });
    assert.equal(commands[1][0], "playPin"); assert.equal(commands[1][1][2], "file:///clip");
    const queue = commands[0][1]; assert.equal(queue.length, 3);
    pins[0] = { ...pins[0], independentAudio: { uri: "file:///newclip", durationSeconds: 277, sizeBytes: 6000, createdAt: 300 } };
    const refreshed = await queue[0].resolveSource(); assert.equal(refreshed.uri, "file:///newclip"); assert.equal(refreshed.pin.positionSeconds, 4925); assert.equal(refreshed.pin.endSeconds, 5202);
  } finally { if (r) await act(async () => r.unmount()); }
});

test("Pin Storage Preferences saves only the chosen mode and displays measured storage without converting old Pins", async () => {
  let settings = { pinStorageMode: "ask" }, listener; const writes = [];
  const Screen = load("app/pin-storage.tsx", {
    "react-native": native, "expo-router": { useRouter: () => ({ back() {}, push() {} }) }, "@expo/vector-icons": { Ionicons: "Icon" },
    "../src/components/SharePinSheet": { useSharePin: () => ({ openSharePin() {} }) },
    "../src/components/Metal": metal, "../src/theme/ThemeProvider": { useTheme: () => theme },
    "../src/state/settings": { getSettings: async () => settings, subscribeSettings: fn => { listener = fn; return () => {}; }, setPinStorageMode: async mode => { writes.push(mode); settings = { pinStorageMode: mode }; listener(settings); } },
    "../src/lib/pinStorage": { isIndependentClipExtractionSupported: () => true, getAudioStorageSummary: async () => ({ downloadsBytes: 1024, archiveBytes: 2048, clipsBytes: 3072, totalBytes: 6144, archivedEpisodes: 1, independentClips: 2 }) },
    "../src/lib/pinStoragePresentation": presentation, "../src/lib/pinStorageUpdates": { subscribePinStorageUpdates: () => () => {} },
    "../src/lib/foregroundPolling": load("src/lib/foregroundPolling.ts", { "./appVisibility": { appVisibility: { getSnapshot: () => true, subscribe: () => () => {} } } }),
  }).default; let r;
  try {
    await act(async () => { r = create(React.createElement(Screen)); await flush(); });
    assert.deepEqual(writes, []);
    await act(async () => { r.root.findByProps({ testID: "pin-storage-mode-independent" }).props.onPress(); await flush(); });
    assert.deepEqual(writes, ["independent"]);
    const words = r.root.findAllByType("Text").map(n => n.children.join("")).join(" ");
    assert.match(words, /Existing Pins/); assert.match(words, /2 clips/); assert.match(words, /6.0 KB/);
  } finally { if (r) await act(async () => r.unmount()); }
});
