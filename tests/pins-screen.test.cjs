const { test } = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { create, act } = require("react-test-renderer");
const { CommonActions, StackActions, StackRouter } = require("@react-navigation/routers");
const load = require("./load-typescript.cjs");
global.IS_REACT_ACT_ENVIRONMENT = true;

test("PinsScreen renders synchronized percentages, preserves cards, and resolves dates without writes", async () => {
  const publication = load("src/lib/pinPresentation.ts");
  const theme = { brandPrimary: "#123456", surfaceVariant: "#eeeeee" };
  const podcast = { id: "p", title: "Library podcast", artworkUrl: "file:///library.png" };
  const pins = [0, 25, 67, 100].map((_progress, i) => ({
    id: "pin" + i, podcastId: "p", episodeId: "e" + i, createdAt: 100 - i,
    positionSeconds: 30, endSeconds: 130, title: "Moment " + i, note: "Note " + i,
    episodeTitle: "Episode " + i, audioUrl: "https://audio/" + i,
    ...(i === 0 ? { pubDate: "2026-01-01T12:00:00Z", podcastTitle: "Saved podcast", podcastArtwork: "file:///saved.png" } : {}),
    ...(i === 1 ? { pubDate: "", podcastTitle: "  " } : {}),
    ...(i === 2 ? { pubDate: "invalid date" } : {}),
  }));
  const originals = JSON.stringify(pins);
  const cached = [
    { id: "e0", podcastId: "p", pubDate: "2026-01-20T12:00:00Z" },
    { id: "e1", podcastId: "p", pubDate: "2026-01-21T12:00:00Z" },
    { id: "e2", podcastId: "other", pubDate: "2026-01-22T12:00:00Z" },
    { id: "other", podcastId: "p", pubDate: "2026-01-23T12:00:00Z" },
  ];
  let player = { pin: null, playing: false, durationSeconds: 0, positionSeconds: 0 };
  let episodeReads = 0;
  let libraryPresent = true, libraryChanged;
  const forbid = () => { throw new Error("Unexpected mutation/playback"); };
  const router = StackRouter({ initialRouteName: "pins" });
  const routerOptions = { routeNames: ["pins", "stacks"], routeParamList: {}, routeGetIdList: {} };
  const initialState = router.getInitialState(routerOptions);
  let navigationState = initialState;
  const navigate = action => {
    navigationState = router.getStateForAction(navigationState, action, routerOptions);
    assert.ok(navigationState, "Expected the stack to handle " + action.type);
  };
  const activeRoute = () => navigationState.routes[navigationState.index].name;
  const Screen = load("app/(tabs)/pins.tsx", {
    "expo-router": { useRouter: () => ({ push: path => navigate(StackActions.push(path.slice(1))) }) },
    "react-native": {
      View: "View", Text: "Text", Pressable: "Pressable", Image: "Image",
      Modal: () => null, TextInput: "TextInput", Alert: { alert() {} },
      FlatList: props => React.createElement("FlatList", null,
        props.data.map((item, index) => React.createElement("Row", { key: item.pin.id }, props.renderItem({ item, index })))),
      Platform: { OS: "android" }, UIManager: {},
      LayoutAnimation: { configureNext() {}, Presets: { easeInEaseOut: {} } },
    },
    "../../src/components/SharePinSheet": { useSharePin: () => ({ openSharePin() {} }) },
    "../../src/components/Metal": {
      MetalSurface: ({ children, ...props }) => React.createElement("MetalSurface", props, children),
      MetalPlayButton: props => React.createElement("Pressable", props),
      MetalButton: props => React.createElement("Pressable", props, React.createElement("Text", null, props.label)),
    },
    "../../src/theme/ThemeProvider": { useTheme: () => theme },
    "../../src/state/player": { usePlayer: () => player },
    "../../src/state/pins": { usePins: () => ({ dismissPending: forbid }) },
    "../../src/state/library": {
      getLibrary: async () => libraryPresent ? ({ p: podcast }) : {}, getPins: async () => pins, getAllPins: async () => ({ p: pins }), subscribeLibrary: fn => { libraryChanged = fn; return () => {}; },
      getEpisodesForPodcast: async id => { assert.equal(id, "p"); episodeReads++; return cached; },
      removePin: forbid,
    },
    "../../src/state/downloads": {
      getDownload: () => ({ status: "done" }), getAllDownloads: () => ({}), subscribeDownloads: () => () => {}, getPlaybackUri: id => "file:///" + id, enqueueDownload: forbid,
    },
    "../../src/lib/storage": {
      readJson: async key => { assert.equal(key, "PIN_PLAYBACK"); return { pin0: 0, pin1: 25, pin2: 67, pin3: 100 }; },
    },
    "../../src/lib/pinPresentation": publication,
    "../../src/lib/pinStorageUpdates": { subscribePinStorageUpdates: fn => { libraryChanged = fn; return () => {}; } },
    "../../src/state/pinStore": { getAllPins: async () => ({ p: pins }), subscribePins: () => () => {}, updatePin: forbid },
    "../../src/lib/pinStorage": { resolvePinSource: async pin => ({ uri: "file:///" + pin.episodeId, status: "reference" }), convertPinsToIndependent: forbid, isIndependentClipExtractionSupported: () => false, cancelPinConversion: forbid, getPinConversionState: () => null, subscribePinConversion: () => () => {} },
    "../../src/lib/pinStoragePresentation": load("src/lib/pinStoragePresentation.ts"),
    "../../src/lib/foregroundPolling": load("src/lib/foregroundPolling.ts", { "./appVisibility": { appVisibility: { getSnapshot: () => true, subscribe: () => () => {} } } }),
    "react-native-gesture-handler/Swipeable": { default: ({ children }) => React.createElement("Swipeable", null, children) },
    "react-native-gesture-handler": { GestureHandlerRootView: "GestureHandlerRootView" },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
  }).default;
  const texts = row => row.findAllByType("Text").map(node => node.children.join(""));
  const bar = row => row.findAllByType("View").find(
    node => node.props.style?.backgroundColor === theme.brandPrimary && typeof node.props.style?.width === "string"
  );
  let renderer;
  try {
    await act(async () => { renderer = create(React.createElement(Screen)); await new Promise(setImmediate); });
    const stacksButton = renderer.root.findAllByType("Pressable").find(node => node.props.label === "Stacks");
    assert.equal(stacksButton.props.icon, "layers-outline");
    await act(async () => stacksButton.props.onPress());
    assert.equal(activeRoute(), "stacks");
    navigate(CommonActions.goBack());
    assert.equal(activeRoute(), "pins");

    await act(async () => stacksButton.props.onPress());
    const Stacks = load("app/(tabs)/stacks.tsx", {
      "expo-router": { useRouter: () => ({ dismissTo: path => navigate(StackActions.popTo(path.slice(1))) }) },
      "react-native": { View: "View", Text: "Text", StyleSheet: { create: styles => styles } },
      "../../src/theme/ThemeProvider": { useTheme: () => theme },
      "../../src/components/SharePinSheet": { useSharePin: () => ({ openSharePin() {} }) },
    "../../src/components/Metal": { MetalSurface: "MetalSurface", MetalButton: "MetalButton" },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
    }).default;
    let stacksRenderer;
    try {
      await act(async () => { stacksRenderer = create(React.createElement(Stacks)); });
      const back = stacksRenderer.root.findByType("MetalButton");
      assert.equal(back.props.label, "Back to Pins");
      await act(async () => back.props.onPress());
      assert.equal(activeRoute(), "pins");
      assert.equal(navigationState.routes.length, 1);
    } finally {
      if (stacksRenderer) await act(async () => stacksRenderer.unmount());
    }

    let rows = renderer.root.findAllByType("Row");
    assert.equal(rows.length, 4);
    [0, 25, 67, 100].forEach((percent, i) => {
      assert.ok(texts(rows[i]).includes(percent + "%"));
      assert.equal(bar(rows[i]).props.style.width, percent + "%");
      assert.ok(texts(rows[i]).includes("1:40"));
      assert.ok(texts(rows[i]).includes("Moment " + i));
      assert.ok(texts(rows[i]).includes("Note " + i));
    });
    assert.deepEqual(rows[0].findByType("Image").props.source, { uri: "file:///saved.png" });
    assert.deepEqual(rows[1].findByType("Image").props.source, { uri: "file:///library.png" });
    assert.ok(texts(rows[0]).includes("Saved podcast"));
    assert.ok(texts(rows[1]).includes("Library podcast"));
    for (let i = 0; i < 4; i++) {
      await act(async () => rows[i].findAllByType("Pressable").find(node => node.props.hitSlop === 6).props.onPress());
    }
    rows = renderer.root.findAllByType("Row");
    assert.ok(texts(rows[0]).includes(new Date(pins[0].pubDate).toLocaleDateString()));
    assert.ok(texts(rows[1]).includes(new Date(cached[1].pubDate).toLocaleDateString()));
    for (const i of [2, 3]) {
      assert.ok(texts(rows[i]).includes("Episode " + i));
      assert.ok(texts(rows[i]).some(text => text.includes("0:30") && text.includes("2:10") && text.includes("1:40")));
      assert.ok(!texts(rows[i]).some(text => text.includes("Invalid Date") || cached.slice(2).some(e => text === new Date(e.pubDate).toLocaleDateString())));
    }
    for (const [fraction, percent] of [[0, 0], [0.25, 25], [2 / 3, 67], [1, 100]]) {
      player = { pin: pins[0], playing: true, durationSeconds: 100, positionSeconds: fraction * 100 };
      await act(async () => renderer.update(React.createElement(Screen)));
      const row = renderer.root.findAllByType("Row")[0];
      assert.ok(texts(row).includes(percent + "%"));
      assert.equal(bar(row).props.style.width, fraction * 100 + "%");
      assert.ok(texts(row).includes("1:40"));
    }
    assert.equal(JSON.stringify(pins), originals);
    assert.equal(episodeReads, 1);
    libraryPresent = false;
    await act(async () => { libraryChanged(); await new Promise(setImmediate); });
    assert.equal(renderer.root.findAllByType("Row").length, 4);
    assert.ok(texts(renderer.root.findAllByType("Row")[0]).includes("Saved podcast"));
    assert.equal(JSON.stringify(pins), originals);
  } finally {
    if (renderer) await act(async () => renderer.unmount());
  }
});
