const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-typescript.cjs");
const places = load("src/lib/usPlaces.ts", { "../data/usPlaces.json": { default: require("../src/data/usPlaces.json") } });
const clone = value => structuredClone(value);
const flush = () => new Promise(setImmediate);
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const LOCAL_KEY = "podstacker.discovery.local.preferences.v1";

function fixture(initial = {}, beforeWrite) {
  const data = clone(initial), writes = [];
  const storage = {
    readJson: async (key, fallback) => clone(data[key] ?? fallback),
    writeJson: async (key, value) => { writes.push({ key, value: clone(value) }); await beforeWrite?.(key, value, writes.length); data[key] = clone(value); },
  };
  const start = () => load("src/state/localDiscovery.ts", { "../lib/storage": storage, "../lib/usPlaces": places });
  return { data, writes, start };
}

test("the state and city picker uses real US place data with local, accent-insensitive suggestions", () => {
  const codes = places.US_STATES.map(state => state.code);
  assert.equal(codes.length, 51);
  assert.equal(new Set(codes).size, 51);
  assert.ok(codes.every(code => /^[A-Z]{2}$/.test(code)));
  assert.deepEqual(places.getUSState(" wy "), { code: "WY", name: "Wyoming" });
  assert.equal(places.getUSState("ZZ"), undefined);
  assert.ok(places.suggestUSCities("WY", "Gi").includes("Gillette"));
  assert.ok(places.suggestUSCities("TX", "Hóuston").includes("Houston"));
  assert.deepEqual(places.suggestUSCities("WY", ""), []);
  assert.deepEqual(places.suggestUSCities("ZZ", "Gi"), []);
  assert.ok(places.suggestUSCities("CA", "San", 3).length <= 3);
});

test("new Local preferences default empty and reading does not seed selections or write data", async () => {
  const f = fixture();
  const store = f.start();
  assert.equal(store.LOCAL_PREFERENCES_KEY, LOCAL_KEY);
  assert.deepEqual(await store.getLocalPreferences(), { stateCode: "", city: "", query: "" });
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.data, {});
});

test("preference normalization rejects invalid states and safely bounds manual fields without migration writes", async () => {
  for (const saved of [null, [], "bad", { stateCode: "ZZ", city: "Keep out", query: "  news  " }]) {
    const f = fixture({ [LOCAL_KEY]: saved });
    const value = await f.start().getLocalPreferences();
    assert.equal(value.stateCode, "");
    assert.equal(value.city, "");
    assert.equal(value.query, saved && typeof saved === "object" && saved.query ? "news" : "");
    assert.deepEqual(f.writes, []);
  }
  const f = fixture({ [LOCAL_KEY]: { stateCode: " wy ", city: "  " + "G".repeat(120) + "  ", query: "  " + "Q".repeat(150) + "  " } });
  const value = await f.start().getLocalPreferences();
  assert.equal(value.stateCode, "WY");
  assert.equal(value.city.length, 100);
  assert.equal(value.query.length, 120);
  assert.deepEqual(f.writes, []);
});

test("saving and reloading Local fields only changes its separate key and preserves all existing app records", async () => {
  const existing = {
    "podstacker.library.v1": { podcast: { id: "podcast", title: "Keep" } },
    "podstacker.episodes.v1": { podcast: [{ id: "episode" }] },
    "podstacker.downloads.v1": { episode: { status: "done", localUri: "file:///keep.mp3" } },
    "podstacker.pins.v1": { podcast: [{ id: "pin", note: "Keep" }] },
    "podstacker.discovery.countries.v1": ["DE", "JP"],
    "podstacker.playback.v1": { episode: { position: 31 } },
    "podstacker.settings.v1": { playerLayout: "rightThumb", autoDeleteListenedDownloads: true },
    STACKS: ["Keep"],
  };
  const f = fixture(existing);
  const store = f.start();
  await store.saveLocalPreferences({ stateCode: "wy", city: "  Gillette  ", query: "  local news  " });
  assert.deepEqual(await f.start().getLocalPreferences(), { stateCode: "WY", city: "Gillette", query: "local news" });
  for (const [key, value] of Object.entries(existing)) assert.deepEqual(f.data[key], value);
  assert.deepEqual(f.writes.map(write => write.key), [LOCAL_KEY]);
  await store.saveLocalPreferences({ stateCode: "WY", city: "", query: "" });
  assert.deepEqual(await f.start().getLocalPreferences(), { stateCode: "WY", city: "", query: "" });
  for (const [key, value] of Object.entries(existing)) assert.deepEqual(f.data[key], value);
});

test("rapid saves are serialized and the latest complete search wins even if the first write is delayed", async () => {
  const firstWrite = deferred();
  const f = fixture({}, async (_key, _value, index) => { if (index === 1) await firstWrite.promise; });
  const store = f.start();
  const first = store.saveLocalPreferences({ stateCode: "WY", city: "Gillette", query: "news" });
  const second = store.saveLocalPreferences({ stateCode: "CA", city: "Los Angeles", query: "film" });
  const lastFields = { stateCode: "TX", city: "Austin", query: "music" };
  const third = store.saveLocalPreferences(lastFields);
  lastFields.city = "Mutated after save call";
  await flush();
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].value.city, "Gillette");
  firstWrite.resolve();
  await Promise.all([first, second, third]);
  assert.deepEqual(f.writes.map(write => write.value.stateCode), ["WY", "CA", "TX"]);
  assert.deepEqual(await f.start().getLocalPreferences(), { stateCode: "TX", city: "Austin", query: "music" });
  assert.ok(f.writes.every(write => write.key === LOCAL_KEY));
});

test("a failed Local save preserves prior fields and does not block the next save", async () => {
  let fail = false;
  const f = fixture({ [LOCAL_KEY]: { stateCode: "WY", city: "Gillette", query: "news" } }, async () => { if (fail) throw new Error("Disk unavailable"); });
  const store = f.start();
  fail = true;
  await assert.rejects(store.saveLocalPreferences({ stateCode: "CA", city: "Los Angeles", query: "film" }), /Disk unavailable/);
  assert.deepEqual(await store.getLocalPreferences(), { stateCode: "WY", city: "Gillette", query: "news" });
  fail = false;
  await store.saveLocalPreferences({ stateCode: "TX", city: "Austin", query: "music" });
  assert.deepEqual(await f.start().getLocalPreferences(), { stateCode: "TX", city: "Austin", query: "music" });
});
