const { test } = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { create, act } = require("react-test-renderer");
const load = require("./load-typescript.cjs");

global.IS_REACT_ACT_ENVIRONMENT = true;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const theme = {
  textPrimary: "#fff", textSecondary: "#ddd", textTertiary: "#aaa",
  brandPrimary: "#fad", surfaceVariant: "#333", surface: "#222",
  divider: "#444", error: "#f66", success: "#3c8",
};
const markets = [
  { code: "DE", name: "Germany", flag: "🇩🇪", languages: [{ code: "de", name: "German" }] },
  { code: "JP", name: "Japan", flag: "🇯🇵", languages: [{ code: "ja", name: "Japanese" }] },
  { code: "CA", name: "Canada", flag: "🇨🇦", languages: [{ code: "en", name: "English" }, { code: "fr", name: "French" }] },
];
const categories = [{ id: 1545, name: "Sports" }];
const podcast = (id, title, language) => ({ id, title, language, feedUrl: "https://example.org/" + id, source: "apple", addedAt: 0 });
const page = (podcasts, scopeLabel = "Apple Podcasts market") => ({ podcasts, hasMore: false, scopeLabel });
const byCode = code => markets.find(market => market.code === code);

function renderList(type, props) {
  const rows = props.data.map((item, index) => React.createElement(
    "Row", { key: props.keyExtractor(item) },
    props.renderItem({ item, index, getIndex: () => index, isActive: false, drag: () => props.onDragBegin?.(index) }),
  ));
  return React.createElement(type, props,
    props.ListHeaderComponent,
    rows.length ? rows : props.ListEmptyComponent,
    props.ListFooterComponent,
  );
}

async function mount({ codes = ["DE", "JP", "CA"], fetch = async () => page([]) } = {}) {
  let renderer;
  let back;
  const calls = [];
  const opened = [];
  const orders = [];
  const added = [];
  const removed = [];
  const RN = {
    View: "View", Text: "Text", Pressable: "Pressable", Image: "Image",
    TextInput: "TextInput", ActivityIndicator: "ActivityIndicator", ScrollView: "ScrollView",
    StyleSheet: { create: value => value, hairlineWidth: 1 },
    Keyboard: { dismiss() {}, addListener: () => ({ remove() {} }) },
    BackHandler: {
      addEventListener(_event, handler) {
        back = handler;
        return { remove() { if (back === handler) back = undefined; } };
      },
    },
    FlatList: props => renderList("List", props),
  };
  const common = {
    "react-native": RN,
    "@expo/vector-icons": { Ionicons: "Icon" },
    "../../theme/ThemeProvider": { useTheme: () => theme },
    "../Metal": {
      MetalSurface: props => React.createElement("Surface", props, props.children),
      MetalButton: props => React.createElement("Pressable", props),
    },
  };
  const countryMarkets = { COUNTRY_MARKETS: markets, getCountryMarket: byCode };
  const controls = load("src/components/countryDiscovery/controls.tsx", common);
  const Home = load("src/components/countryDiscovery/CountryHome.tsx", {
    ...common,
    "./controls": controls,
    "../../lib/countryMarkets": countryMarkets,
    "../../lib/directories/countryDiscovery": {
      COUNTRY_CATEGORIES: categories,
      fetchCountryDiscovery: request => {
        calls.push(request);
        return fetch(request);
      },
    },
  });
  const Discovery = load("src/components/countryDiscovery/index.tsx", {
    ...common,
    "./controls": controls,
    "./CountryHome": Home,
    "expo-router": { useFocusEffect: callback => React.useEffect(callback, [callback]) },
    "react-native-draggable-flatlist": {
      default: props => renderList("DraggableList", props),
      ScaleDecorator: props => React.createElement("Scale", props, props.children),
    },
    "../../lib/countryMarkets": countryMarkets,
    "../../state/countries": {
      useMyCountries() {
        const [saved, setSaved] = React.useState(codes);
        return {
          codes: saved,
          loading: false,
          error: null,
          reload: async () => {},
          addCountry: async code => {
            added.push(code);
            setSaved(previous => [...new Set([...previous, code])]);
          },
          removeCountry: async code => {
            removed.push(code);
            setSaved(previous => previous.filter(item => item !== code));
          },
          reorderCountries: async next => {
            orders.push(next);
            setSaved(next);
          },
        };
      },
    },
  }).default;
  await act(async () => {
    renderer = create(React.createElement(Discovery, { onOpenPodcast: item => opened.push(item) }));
  });
  const find = (type, testID) => renderer.root.findAllByType(type).find(node => node.props.testID === testID);
  return {
    renderer, calls, opened, orders, added, removed, find,
    async press(testID) {
      const node = find("Pressable", testID);
      assert.ok(node, "Missing press target " + testID);
      await act(async () => {
        node.props.onPressIn?.();
        node.props.onPress();
      });
    },
    async type(testID, value) {
      const node = find("TextInput", testID);
      assert.ok(node, "Missing input " + testID);
      await act(async () => node.props.onChangeText(value));
    },
    async goBack() {
      assert.ok(back);
      await act(async () => assert.equal(back(), true));
    },
    async settle(ms = 10) {
      await act(async () => delay(ms));
    },
    async close() {
      await act(async () => renderer.unmount());
    },
  };
}

test("picker finds a country by name, distinguishes saved entries, and opens the newly saved market", async () => {
  const f = await mount({ codes: ["DE"] });
  try {
    await f.press("add-country");
    assert.equal(f.find("Pressable", "add-country-DE").props.disabled, true);
    await f.type("search-countries", "japan");
    assert.ok(f.find("Pressable", "add-country-JP"));
    assert.equal(f.find("Pressable", "add-country-CA"), undefined);
    await f.press("add-country-JP");
    await f.settle();
    assert.deepEqual(f.added, ["JP"]);
    assert.ok(f.find("View", "country-home-JP"));
    await f.goBack();
    assert.ok(f.find("Pressable", "saved-country-JP"));
  } finally {
    await f.close();
  }
});

test("dragging saves reordered country codes without opening the row", async () => {
  const f = await mount();
  try {
    const row = f.find("Pressable", "saved-country-DE");
    const list = f.renderer.root.findByType("DraggableList");
    const releaseTap = row.props.onPress;
    await act(async () => {
      row.props.onPressIn();
      row.props.onLongPress();
    });
    await act(async () => list.props.onDragEnd({ data: [byCode("JP"), byCode("CA"), byCode("DE")], from: 0, to: 2 }));
    await act(async () => releaseTap());
    assert.deepEqual(f.orders, [["JP", "CA", "DE"]]);
    assert.ok(f.find("View", "my-countries"));
    assert.deepEqual(f.renderer.root.findByType("DraggableList").props.data.map(item => item.code), ["JP", "CA", "DE"]);
    await f.press("saved-country-DE");
    assert.ok(f.find("View", "country-home-DE"));
    await f.goBack();
    await f.press("remove-country-CA");
    assert.deepEqual(f.removed, ["CA"]);
    assert.equal(f.find("Pressable", "saved-country-CA"), undefined);
  } finally {
    await f.close();
  }
});

test("a late German search response cannot display in a Japanese search", async () => {
  let finishGermany;
  const germany = new Promise(resolve => { finishGermany = resolve; });
  const japanese = podcast("apple:2", "日本語ニュース", "ja");
  const f = await mount({
    fetch: async request => request.query === "Fußball"
      ? germany
      : page(request.query === "日本語" ? [japanese] : []),
  });
  try {
    await f.press("saved-country-DE");
    await f.type("country-podcast-search", "Fußball");
    assert.equal(f.calls.some(request => request.query === "Fußball"), false);
    await f.settle(380);
    const pending = f.calls.find(request => request.query === "Fußball");
    assert.equal(pending.countryCode, "DE");
    await f.goBack();
    await f.press("saved-country-JP");
    await f.type("country-podcast-search", "日本語");
    await f.settle(380);
    assert.equal(f.calls.at(-1).countryCode, "JP");
    assert.equal(f.calls.at(-1).query, "日本語");
    assert.equal(pending.signal.aborted, true);
    await act(async () => finishGermany(page([podcast("apple:1", "Deutscher Fußball", "de")])));
    assert.equal(f.find("Pressable", "country-podcast-apple:1"), undefined);
    await f.press("country-podcast-apple:2");
    assert.deepEqual(f.opened, [japanese]);
  } finally {
    await f.close();
  }
});

test("Canada keeps the selected language through its Sports chart and search", async () => {
  const f = await mount();
  try {
    await f.press("saved-country-CA");
    await f.settle();
    assert.equal(f.calls.at(-1).language, "en");
    await f.press("country-language-fr");
    await f.settle();
    await f.press("country-category-1545");
    await f.settle();
    const sport = f.calls.at(-1);
    assert.equal(sport.countryCode, "CA");
    assert.equal(sport.categoryId, 1545);
    assert.equal(sport.language, "fr");
    assert.equal(f.find("Pressable", "country-language-fr").props.accessibilityState.selected, true);
    await f.goBack();
    assert.equal(f.find("Pressable", "country-language-fr").props.accessibilityState.selected, true);
    await f.press("country-language-all");
    await f.type("country-podcast-search", "actualité");
    await f.settle(380);
    const search = f.calls.at(-1);
    assert.equal(search.countryCode, "CA");
    assert.equal(search.categoryId, undefined);
    assert.equal(search.language, "all");
    assert.equal(search.query, "actualité");
  } finally {
    await f.close();
  }
});
