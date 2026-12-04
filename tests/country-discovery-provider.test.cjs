const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-typescript.cjs");

const markets = load("src/lib/countryMarkets.ts");
function appleRecord(id, country, extra = {}) {
  return {
    collectionId: id,
    collectionName: country + " show " + id,
    artistName: "Publisher " + country,
    artworkUrl600: "https://art.example/" + id + ".jpg",
    feedUrl: "https://feeds.example/" + country + "/" + id,
    ...extra,
  };
}
function legacyChart(ids) {
  return {
    feed: {
      id: { label: "https://itunes.apple.com/ca/rss/toppodcasts/genre=1545/json" },
      entry: ids.map(id => ({
        id: { attributes: { "im:id": String(id) } },
        summary: { label: "<p>Chart description</p>" },
      })),
    },
  };
}
function fixture(t, directory, feed = () => "<rss><channel><language>de-DE</language></channel></rss>") {
  const before = global.fetch;
  const urls = [];
  const feeds = [];
  global.fetch = async url => {
    const parsed = new URL(url);
    urls.push(parsed);
    const response = await directory(parsed);
    return response instanceof Response ? response : Response.json(response);
  };
  t.after(() => { global.fetch = before; });
  const apple = load("src/lib/directories/apple.ts");
  const api = load("src/lib/directories/countryDiscovery.ts", {
    "./apple": apple,
    "../countryMarkets": markets,
    "expo/fetch": { fetch: async url => {
      feeds.push(url);
      return new Response(feed(url));
    } },
  });
  return { api, apple, urls, feeds };
}

test("native-language search uses the exact country storefront and preserves the existing Apple identity", async t => {
  const f = fixture(t, url => {
    assert.equal(url.pathname, "/search");
    assert.equal(url.searchParams.get("term"), "ニュース");
    assert.equal(url.searchParams.get("country"), "JP");
    assert.equal(url.searchParams.get("media"), "podcast");
    assert.equal(url.searchParams.get("entity"), "podcast");
    const result = appleRecord(142, "JP", { collectionName: "日本語ニュース" });
    return { results: [result, result, { ...result, collectionId: 144 }, { collectionName: "No feed" }] };
  }, () => "<rss><channel><language>ja-JP</language><description>ニュース &amp; 解説</description><item><language>en</language></item>");
  const result = await f.api.fetchCountryDiscovery({ countryCode: "jp", query: " ニュース ", language: "ja" });
  assert.equal(result.podcasts.length, 1);
  const [podcast] = result.podcasts;
  assert.equal(podcast.id, "apple:142");
  assert.equal(podcast.title, "日本語ニュース");
  assert.equal(podcast.language, "ja");
  assert.equal(podcast.description, "ニュース & 解説");
  assert.equal(podcast.publisher, "Publisher JP");
  assert.equal(podcast.feedUrl, "https://feeds.example/JP/142");
  assert.equal(podcast.source, "apple");
  assert.match(result.scopeLabel, /Japan storefront/);
});

test("country Sports chart uses the Apple genre URL, keeps ranking, and filters by actual Canadian feed languages", async t => {
  const ids = Array.from({ length: 27 }, (_, index) => index + 1);
  const f = fixture(t, url => {
    if (url.pathname.includes("/rss/")) {
      assert.equal(url.pathname, "/ca/rss/toppodcasts/limit=100/genre=1545/json");
      assert.equal(url.searchParams.has("term"), false);
      return legacyChart(ids);
    }
    assert.equal(url.pathname, "/lookup");
    assert.equal(url.searchParams.get("country"), "CA");
    return { results: url.searchParams.get("id").split(",").reverse().map(id => appleRecord(Number(id), "CA")) };
  }, url => url.endsWith("/13")
    ? '<feed xml:lang="fra-CA"><subtitle>Sport</subtitle><entry></entry></feed>'
    : url.endsWith("/12")
      ? "<rss><channel><item><language>fr</language></item></channel></rss>"
      : "<rss><channel><language>en-CA</language></channel></rss>");

  const options = { countryCode: "CA", categoryId: 1545 };
  const english = await f.api.fetchCountryDiscovery({ ...options, language: "en" });
  assert.deepEqual(english.podcasts.map(podcast => podcast.id), ids.slice(0, 11).map(id => "apple:" + id));
  assert.match(english.scopeLabel, /Canada Sports chart/);
  const french = await f.api.fetchCountryDiscovery({ ...options, language: "fr" });
  assert.deepEqual(french.podcasts.map(podcast => [podcast.id, podcast.language]), [["apple:13", "fr"]]);
  assert.equal(french.nextPage, 3);
  assert.equal(french.hasMore, true);
  const all = await f.api.fetchCountryDiscovery({ ...options, language: "all" });
  assert.equal(all.podcasts.length, 12);
  assert.equal(all.podcasts.at(-1).language, undefined);
  assert.equal(all.podcasts[0].description, "Chart description");
  assert.equal(f.urls.filter(url => url.pathname.includes("/rss/")).length, 1);
});

test("category fallback filters only the requested market's chart and labels that narrower scope", async t => {
  const f = fixture(t, url => {
    if (url.pathname.includes("/rss/")) return new Response(null, { status: 404 });
    if (url.hostname === "rss.applemarketingtools.com") {
      assert.match(url.pathname, /^\/api\/v2\/de\/podcasts\//);
      return { feed: { country: "de", results: [{ id: "10" }, { id: "11" }] } };
    }
    assert.equal(url.searchParams.get("country"), "DE");
    return { results: [
      appleRecord(10, "DE", { genreIds: ["1545"] }),
      appleRecord(11, "DE", { genreIds: ["1489"] }),
    ] };
  });
  const result = await f.api.fetchCountryDiscovery({ countryCode: "DE", categoryId: 1545, language: "de" });
  assert.deepEqual(result.podcasts.map(podcast => podcast.id), ["apple:10"]);
  assert.match(result.scopeLabel, /Germany Top Shows filtered by genre/);
  await assert.rejects(f.api.fetchCountryDiscovery({ countryCode: "ZZ" }), /unsupported/);
  assert.equal(f.urls.length, 3);
});

test("search caches partition by country and query, and refresh uses a fresh country-scoped request", async t => {
  const f = fixture(t, url => {
    const country = url.searchParams.get("country");
    const offset = country === "JP" ? 200 : 100;
    return { results: Array.from({ length: 14 }, (_, index) => appleRecord(offset + index, country)) };
  });
  const de = { countryCode: "DE", query: "topic", language: "all" };
  const jp = { ...de, countryCode: "JP" };
  const first = await f.api.fetchCountryDiscovery(de);
  const japan = await f.api.fetchCountryDiscovery(jp);
  assert.equal(first.podcasts[0].id, "apple:100");
  assert.equal(japan.podcasts[0].id, "apple:200");
  assert.strictEqual(await f.api.fetchCountryDiscovery(de), first);
  const more = await f.api.fetchCountryDiscovery({ ...de, page: first.nextPage });
  assert.deepEqual(more.podcasts.map(podcast => podcast.id), ["apple:112", "apple:113"]);
  assert.equal(more.hasMore, false);
  await f.api.fetchCountryDiscovery({ ...de, refresh: true });
  assert.deepEqual(f.urls.map(url => url.searchParams.get("country")), ["DE", "JP", "DE"]);
});

test("refresh starts a new catalog snapshot and pagination cannot reuse an earlier chart page", async t => {
  let revision = 0;
  const f = fixture(t, url => {
    if (url.hostname === "rss.applemarketingtools.com") {
      const base = ++revision === 1 ? 1 : 101;
      return { feed: { country: "de", results: Array.from({ length: 24 }, (_, index) => ({ id: String(base + index) })) } };
    }
    return { results: url.searchParams.get("id").split(",").map(id => appleRecord(Number(id), "DE")) };
  });
  const scope = { countryCode: "DE", language: "all" };
  const first = await f.api.fetchCountryDiscovery(scope);
  const oldSecond = await f.api.fetchCountryDiscovery({ ...scope, page: 2, snapshot: first.snapshot });
  assert.equal(oldSecond.podcasts[0].id, "apple:13");
  const refresh = await f.api.fetchCountryDiscovery({ ...scope, refresh: true });
  assert.notEqual(refresh.snapshot, first.snapshot);
  const newSecond = await f.api.fetchCountryDiscovery({ ...scope, page: 2, snapshot: refresh.snapshot });
  assert.equal(newSecond.podcasts[0].id, "apple:113");
  const expiredCursor = await f.api.fetchCountryDiscovery({ ...scope, page: 2, snapshot: first.snapshot });
  assert.strictEqual(expiredCursor, refresh);
});

test("aborting one screen's request leaves a same-scope waiter intact and never requests a fallback market", async t => {
  let finish;
  const f = fixture(t, () => new Promise(resolve => { finish = resolve; }));
  const options = { countryCode: "DE", query: "podcast", language: "all" };
  const controller = new AbortController();
  const leaving = f.api.fetchCountryDiscovery({ ...options, signal: controller.signal });
  const continuing = f.api.fetchCountryDiscovery(options);
  controller.abort();
  await assert.rejects(leaving, { name: "AbortError" });
  finish({ results: [appleRecord(120, "DE")] });
  assert.equal((await continuing).podcasts[0].id, "apple:120");
  assert.equal(f.urls.length, 1);
  assert.equal(f.urls[0].searchParams.get("country"), "DE");
});
