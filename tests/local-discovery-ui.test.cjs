const { test } = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { create, act } = require("react-test-renderer");
const load = require("./load-typescript.cjs");

global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise(setImmediate);
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const places = load("src/lib/usPlaces.ts", { "../data/usPlaces.json": { default: require("../src/data/usPlaces.json") } });
const theme = { textPrimary: "#fff", textSecondary: "#ddd", textTertiary: "#aaa", brandPrimary: "#0dc", surfaceVariant: "#333", surface: "#222", divider: "#444" };
const podcast = id => ({ id, title: "Local show " + id, publisher: "Local publisher", feedUrl: "https://publisher.example/" + id + ".rss", source: "apple", addedAt: 0 });
const result = (id, kind = "reported") => ({ podcast: podcast(id), evidence: { kind, label: kind === "possible" ? "Possible local match" : "Publisher-reported location", excerpt: "Recorded in Gillette, Wyoming.", sourceUrl: "https://publisher.example/" + id } });
const page = (results = [], warnings = []) => ({ results, warnings });

function renderList(props) {
  const rows = props.data.map((item, index) => React.createElement("Row", { key: props.keyExtractor(item) }, props.renderItem({ item, index })));
  return React.createElement("List", props, props.ListHeaderComponent, rows.length ? rows : props.ListEmptyComponent, props.ListFooterComponent);
}

async function mount({ preferences = async () => ({ stateCode: "", city: "", query: "" }), search = async () => page() } = {}) {
  const calls = [], saves = [], opened = [], sources = [];
  let dismisses = 0;
  const native = {
    View: "View", Text: "Text", Pressable: "Pressable", Image: "Image", TextInput: "TextInput",
    FlatList: props => renderList(props),
    Modal: props => props.visible ? React.createElement("Modal", props, props.children) : null,
    Keyboard: { dismiss: () => { dismisses++; } },
    Linking: { openURL: async url => { sources.push(url); } },
    useWindowDimensions: () => ({ width: 390, height: 844 }),
  };
  const Component = load("src/components/localDiscovery/index.tsx", {
    "react-native": native,
    "@expo/vector-icons": { Ionicons: "Icon" },
    "../../theme/ThemeProvider": { useTheme: () => theme },
    "../../lib/usPlaces": places,
    "../../lib/directories/localDiscovery": { searchLocalPodcasts: request => { calls.push(request); return search(request); } },
    "../../state/localDiscovery": { getLocalPreferences: preferences, saveLocalPreferences: async value => { saves.push({ ...value }); } },
    "../Metal": {
      MetalSurface: props => React.createElement("Surface", props, props.children),
      MetalButton: props => React.createElement("Pressable", props, React.createElement("Text", null, props.label)),
    },
    "../countryDiscovery/controls": {
      CountryKeyboardViewport: props => React.createElement("Viewport", props, props.children),
      StatusMessage: props => React.createElement("StatusMessage", props,
        React.createElement("Text", null, props.message),
        props.onRetry ? React.createElement("Pressable", { testID: "local-retry", onPress: props.onRetry }, React.createElement("Text", null, "Retry")) : null),
    },
  }).default;
  let renderer;
  await act(async () => { renderer = create(React.createElement(Component, { onOpenPodcast: item => opened.push(item) })); await flush(); });
  const find = (type, id) => renderer.root.findAllByType(type).find(node => node.props.testID === id);
  return {
    calls, saves, opened, sources, renderer, find,
    texts: () => renderer.root.findAllByType("Text").map(node => node.children.join("")).join(" "),
    async press(id) { const button = find("Pressable", id); assert.ok(button, "Missing button " + id); assert.ok(!button.props.disabled, "Disabled button " + id); await act(async () => { button.props.onPress(); await flush(); }); },
    async type(id, value) { const input = find("TextInput", id); assert.ok(input, "Missing input " + id); await act(async () => { input.props.onChangeText(value); await flush(); }); },
    async state(code) { await this.press("local-state-picker"); await this.press("local-state-" + code); },
    async settle() { await act(async () => { await flush(); }); },
    async close() { await act(async () => renderer.unmount()); },
  };
}

test("Local starts with manual state/city controls and typing never performs a discovery or location request", async () => {
  const f = await mount();
  try {
    assert.equal(f.find("Pressable", "local-find").props.disabled, true);
    assert.equal(f.find("TextInput", "local-city").props.editable, false);
    assert.ok(!/GPS|current location|ZIP code/i.test(f.texts()));
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.saves, []);
    await f.press("local-state-picker");
    await f.type("local-state-search", "wyoming");
    assert.ok(f.find("Pressable", "local-state-WY"));
    assert.equal(f.find("Pressable", "local-state-CA"), undefined);
    await f.press("local-state-WY");
    assert.equal(f.find("TextInput", "local-city").props.editable, true);
    assert.equal(f.find("Pressable", "local-find").props.disabled, false);
    await f.type("local-city", "Gi");
    assert.ok(f.find("Pressable", "local-city-suggestion-Gillette"));
    await f.type("local-keyword", "history");
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.saves, []);
  } finally { await f.close(); }
});

test("city suggestions use real Census places and manual Find preserves city and keyword scope", async () => {
  const f = await mount();
  try {
    await f.state("WY");
    await f.type("local-city", "Gi");
    await f.press("local-city-suggestion-Gillette");
    assert.equal(f.find("TextInput", "local-city").props.value, "Gillette");
    assert.equal(f.find("Pressable", "local-city-suggestion-Gillette"), undefined);
    await f.type("local-keyword", "  local businesses  ");
    await f.press("local-find");
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].stateCode, "WY");
    assert.equal(f.calls[0].city, "Gillette");
    assert.equal(f.calls[0].query, "local businesses");
    assert.equal(f.calls[0].refresh, false);
    assert.equal(f.calls[0].signal.aborted, false);
    assert.deepEqual(f.saves, [{ stateCode: "WY", city: "Gillette", query: "local businesses" }]);
    assert.equal(f.find("Text", "local-results-scope").children.join(""), "Gillette, Wyoming");
  } finally { await f.close(); }
});

test("blank City searches the whole selected state and switching states clears the city", async () => {
  const f = await mount();
  try {
    await f.state("WY");
    await f.type("local-city", "Gillette");
    await f.state("CA");
    assert.equal(f.find("TextInput", "local-city").props.value, "");
    assert.match(f.find("TextInput", "local-city").props.placeholder, /entire state/);
    await f.press("local-find");
    assert.equal(f.calls[0].stateCode, "CA");
    assert.equal(f.calls[0].city, "");
    assert.equal(f.find("Text", "local-results-scope").children.join(""), "California");
    assert.equal(f.renderer.root.findAllByType("Modal").length, 0);
  } finally { await f.close(); }
});

test("saved search fields restore without auto-search and a late preference read cannot overwrite edits", async () => {
  const saved = await mount({ preferences: async () => ({ stateCode: "WY", city: "Gillette", query: "news" }) });
  try {
    assert.equal(saved.find("Pressable", "local-state-picker").props.accessibilityLabel, "State: Wyoming");
    assert.equal(saved.find("TextInput", "local-city").props.value, "Gillette");
    assert.equal(saved.find("TextInput", "local-keyword").props.value, "news");
    assert.deepEqual(saved.calls, []);
    assert.deepEqual(saved.saves, []);
  } finally { await saved.close(); }
  const waiting = deferred();
  const f = await mount({ preferences: () => waiting.promise });
  try {
    await f.state("WY");
    await f.type("local-city", "Gillette");
    await f.type("local-keyword", "history");
    await act(async () => { waiting.resolve({ stateCode: "CA", city: "Los Angeles", query: "film" }); await flush(); });
    assert.equal(f.find("Pressable", "local-state-picker").props.accessibilityLabel, "State: Wyoming");
    assert.equal(f.find("TextInput", "local-city").props.value, "Gillette");
    assert.equal(f.find("TextInput", "local-keyword").props.value, "history");
    assert.deepEqual(f.calls, []);
  } finally { await f.close(); }
});

test("changing state aborts the old request and never presents Wyoming results under California", async () => {
  const old = deferred(), california = result("california");
  const f = await mount({ search: request => request.stateCode === "WY" ? old.promise : Promise.resolve(page([california])) });
  try {
    await f.state("WY");
    await f.type("local-city", "Gillette");
    await f.press("local-find");
    const previous = f.calls[0];
    assert.equal(f.find("Pressable", "local-find").props.disabled, true);
    await f.state("CA");
    assert.equal(previous.signal.aborted, true);
    assert.equal(f.find("Text", "local-results-scope"), undefined);
    assert.equal(f.find("Pressable", "local-find").props.disabled, false);
    await f.press("local-find");
    await act(async () => { old.resolve(page([result("wyoming")])); await flush(); });
    assert.ok(f.find("Pressable", "local-podcast-california"));
    assert.equal(f.find("Pressable", "local-podcast-wyoming"), undefined);
    assert.equal(f.find("Text", "local-results-scope").children.join(""), "California");
    await f.press("local-podcast-california");
    assert.deepEqual(f.opened, [california.podcast]);
  } finally { await f.close(); }
});

test("editing city or topic clears visible results and ignores a superseded request failure", async () => {
  const pending = deferred();
  let requestNumber = 0;
  const f = await mount({ search: async () => ++requestNumber === 1 ? page([result("first")]) : pending.promise });
  try {
    await f.state("WY");
    await f.press("local-find");
    assert.ok(f.find("Pressable", "local-podcast-first"));
    await f.type("local-city", "Gillette");
    assert.equal(f.find("Pressable", "local-podcast-first"), undefined);
    await f.press("local-find");
    const previous = f.calls[1];
    await f.type("local-keyword", "science");
    assert.equal(previous.signal.aborted, true);
    await act(async () => { pending.reject(new Error("Old request failed")); await flush(); });
    assert.ok(!f.texts().includes("Old request failed"));
    assert.equal(f.find("Text", "local-results-scope"), undefined);
    assert.equal(f.find("Pressable", "local-find").props.disabled, false);
  } finally { await f.close(); }
});

test("results expose provenance and open the same Podcast object through the existing callback", async () => {
  const show = result("local");
  const f = await mount({ search: async () => page([show], ["Coverage is incomplete."]) });
  try {
    await f.state("WY");
    await f.type("local-city", "Gillette");
    await f.press("local-find");
    assert.ok(f.texts().includes("Coverage is incomplete."));
    assert.ok(f.texts().includes("Publisher-reported location"));
    assert.ok(f.texts().includes("Recorded in Gillette, Wyoming."));
    assert.ok(f.renderer.root.findAllByType("Icon").some(node => node.props.name === "radio-outline"), "Missing artwork uses fallback");
    await f.press("local-evidence-local");
    assert.deepEqual(f.sources, [show.evidence.sourceUrl]);
    assert.deepEqual(f.opened, []);
    await f.press("local-podcast-local");
    assert.equal(f.opened.length, 1);
    assert.equal(f.opened[0], show.podcast);
    assert.equal(f.calls.length, 1);
  } finally { await f.close(); }
});

test("loading failures offer Retry, and Retry/Refresh explicitly bypass a cached result", async () => {
  let count = 0;
  const f = await mount({ search: async () => { if (++count === 1) throw new Error("Directory temporarily unavailable"); return page([result("recovered")]); } });
  try {
    await f.state("WY");
    await f.press("local-find");
    assert.match(f.texts(), /Directory temporarily unavailable/);
    assert.ok(f.find("Pressable", "local-retry"));
    await f.press("local-retry");
    assert.equal(f.calls[1].refresh, true);
    assert.ok(f.find("Pressable", "local-podcast-recovered"));
    assert.equal(f.find("Pressable", "local-retry"), undefined);
    await f.press("local-refresh");
    assert.equal(f.calls[2].refresh, true);
    assert.equal(f.calls[2].stateCode, "WY");
  } finally { await f.close(); }
});

test("Load More reveals additional cached matches without repeating provider requests", async () => {
  const results = Array.from({ length: 31 }, (_, index) => result(String(index)));
  const f = await mount({ search: async () => page(results) });
  try {
    await f.state("WY");
    await f.press("local-find");
    assert.equal(f.find("List", "local-results").props.data.length, 24);
    assert.equal(f.find("Pressable", "local-podcast-30"), undefined);
    await f.press("local-load-more");
    assert.equal(f.find("List", "local-results").props.data.length, 31);
    assert.ok(f.find("Pressable", "local-podcast-30"));
    assert.equal(f.find("Pressable", "local-load-more"), undefined);
    assert.equal(f.calls.length, 1);
  } finally { await f.close(); }
});

test("an empty result is honest and unmounting cancels outstanding work", async () => {
  const f = await mount();
  try {
    await f.state("WY");
    await f.press("local-find");
    assert.match(f.texts(), /No podcasts with matching local-origin evidence were found/);
    assert.equal(f.find("List", "local-results").props.data.length, 0);
  } finally { await f.close(); }
  const pending = deferred();
  const waiting = await mount({ search: () => pending.promise });
  await waiting.state("WY");
  await waiting.press("local-find");
  const request = waiting.calls[0];
  await waiting.close();
  assert.equal(request.signal.aborted, true);
  pending.resolve(page([result("late")]));
  await flush();
  assert.deepEqual(waiting.opened, []);
});
