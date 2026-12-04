const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-typescript.cjs");

const markets = load("src/lib/countryMarkets.ts");

function fixture(saved = {}, writeError) {
  const data = JSON.parse(JSON.stringify(saved));
  const writes = [];
  const storage = {
    readJson: async (key, fallback) => structuredClone(data[key] ?? fallback),
    writeJson: async (key, value) => {
      if (writeError?.()) throw new Error("Disk unavailable");
      writes.push(key);
      data[key] = structuredClone(value);
    },
  };
  const start = () => load("src/state/countries.ts", {
    "../lib/countryMarkets": markets,
    "../lib/storage": storage,
  });
  return { data, writes, start };
}

test("the Apple market picker has unique ISO codes and major local language choices", () => {
  const codes = markets.COUNTRY_MARKETS.map(market => market.code);
  assert.ok(codes.length >= 170);
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(codes.every(code => /^[A-Z]{2}$/.test(code)));
  const languages = code => markets.getCountryMarket(code).languages.map(language => language.code);
  assert.equal(markets.getCountryMarket(" de ").flag, "🇩🇪");
  assert.deepEqual(languages("DE"), ["de"]);
  assert.deepEqual(languages("JP"), ["ja"]);
  assert.deepEqual(languages("CA"), ["en", "fr"]);
  assert.deepEqual(languages("CH"), ["de", "fr", "it"]);
  assert.deepEqual(languages("BE"), ["nl", "fr", "de"]);
  assert.equal(markets.getCountryMarket("ZZ"), undefined);
});

test("new users start empty and country add/reorder is serialized, deduplicated, and reloads in order", async () => {
  const f = fixture();
  const store = f.start();
  assert.deepEqual(await store.getMyCountries(), []);
  assert.deepEqual(f.writes, []);
  await Promise.all([store.addCountry("de"), store.addCountry("JP"), store.addCountry("DE"), store.addCountry("CA")]);
  await store.reorderCountries(["ca", "DE", "CA", "jp", "GB"]);
  assert.deepEqual(await store.getMyCountries(), ["CA", "DE", "JP"]);
  assert.deepEqual(await f.start().getMyCountries(), ["CA", "DE", "JP"]);
  await assert.rejects(store.addCountry("zz"), /unsupported/);
  assert.ok(f.writes.every(key => key === store.COUNTRY_STORAGE_KEY));
});

test("removing a country changes only its own key and keeps subscriptions, downloads, pins, stacks and progress", async () => {
  const original = {
    "podstacker.library.v1": { show: { id: "show" } },
    "podstacker.downloads.v1": { ep: { status: "done" } },
    "podstacker.pins.v1": { show: [{ note: "Keep me" }] },
    STACKS: ["Keep"],
    "podstacker.playback.v1": { ep: 41 },
    "podstacker.settings.v1": { theme: "dark" },
  };
  const f = fixture(original);
  const store = f.start();
  await store.addCountry("DE");
  await store.addCountry("JP");
  await store.removeCountry("de");
  assert.deepEqual(await f.start().getMyCountries(), ["JP"]);
  for (const [key, value] of Object.entries(original)) assert.deepEqual(f.data[key], value);
  assert.deepEqual(new Set(f.writes), new Set([store.COUNTRY_STORAGE_KEY]));
});

test("a failed write does not change the visible order or block the next mutation", async () => {
  let fail = false;
  const f = fixture({}, () => fail);
  const store = f.start();
  await store.addCountry("DE");
  fail = true;
  await assert.rejects(store.addCountry("CA"), /Disk unavailable/);
  assert.deepEqual(await store.getMyCountries(), ["DE"]);
  fail = false;
  await store.addCountry("JP");
  assert.deepEqual(await f.start().getMyCountries(), ["DE", "JP"]);
});
