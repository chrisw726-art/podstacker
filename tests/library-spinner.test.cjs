const { test } = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { create, act } = require("react-test-renderer");
const load = require("./load-typescript.cjs");
global.IS_REACT_ACT_ENVIRONMENT = true;

test("Library refresh owns one stable animation graph and stops every loop on completion or unmount", async () => {
  const loops = [];
  let values = 0, interpolations = 0, finishRefresh;
  class Value {
    constructor() { values++; }
    setValue() {}
    interpolate(config) { interpolations++; return config; }
  }
  const podcast = { id: "show", title: "Test podcast" };
  const Library = load("app/(tabs)/library.tsx", {
    "react-native": {
      View: "View", Text: "Text", Image: "Image", Pressable: "Pressable", FlatList: "FlatList",
      Animated: {
        Value, Text: "AnimatedText", timing: (_value, options) => options,
        loop(options) {
          const owned = { options, starts: 0, stops: 0, start() { this.starts++; }, stop() { this.stops++; } };
          loops.push(owned);
          return owned;
        },
      },
    },
    "expo-router": { useRouter: () => ({ push() { throw Error("Unexpected navigation"); } }) },
    "../../src/theme/ThemeProvider": { useTheme: () => ({ brandPrimary: "#abc", brandSecondary: "#def" }) },
    "../../src/state/library": {
      useLibrary: () => ({
        podcasts: [podcast], refreshing: false, newEpisodes: {},
        reloadLibrary: async () => {}, refreshLibrary: async () => {},
      }),
      refreshSinglePodcast: () => new Promise(resolve => { finishRefresh = resolve; }),
    },
    "../../src/state/listPreferences": { useListPreferences: () => ({ order: [], loaded: true }) },
    "../../src/lib/listOrder": { applyListOrder: items => items },
    "../../src/components/Metal": { MetalSurface: "MetalSurface", MetalButton: "MetalButton" },
    "react-native-draggable-flatlist": {
      default: props => React.createElement("FlatList", null, props.data.map(item =>
        React.createElement(React.Fragment, { key: item.id }, props.renderItem({ item, drag() {}, isActive: false })))),
    },
    "react-native-gesture-handler/Swipeable": { default: "Swipeable" },
    "react-native-gesture-handler": { GestureHandlerRootView: "GestureHandlerRootView" },
  }).default;
  let renderer;
  const refresh = async () => {
    const button = renderer.root.findAllByType("Pressable").find(node => node.props.accessibilityLabel === "Refresh Test podcast");
    await act(async () => button.props.onPress({ stopPropagation() {} }));
  };
  try {
    await act(async () => { renderer = create(React.createElement(Library)); });
    assert.equal(values, 1);
    assert.equal(interpolations, 1);
    await refresh();
    assert.equal(loops.length, 1);
    assert.equal(loops[0].starts, 1);
    assert.equal(loops[0].options.useNativeDriver, true);
    await act(async () => { finishRefresh(0); await new Promise(setImmediate); });
    assert.equal(loops[0].stops, 1);
    assert.equal(values, 1);
    assert.equal(interpolations, 1);
    await refresh();
    assert.equal(loops.length, 2);
    assert.equal(loops[1].starts, 1);
    await act(async () => renderer.unmount());
    renderer = null;
    assert.deepEqual(loops.map(loop => loop.stops), [1, 1]);
    await act(async () => { finishRefresh(0); await new Promise(setImmediate); });
  } finally {
    if (renderer) await act(async () => renderer.unmount());
  }
});
