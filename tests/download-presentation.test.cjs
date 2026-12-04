const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-typescript.cjs");
const { buildDownloadRows, sortDownloads, getDownloadDate, getPodcastMetadata } = load("src/lib/downloadPresentation.ts");
const record = (id, extra = {}) => ({ episodeId: id, podcastId: id, episodeTitle: id, audioUrl: "url/" + id, status: "done", progress: 1, ...extra });
const ids = values => values.map(value => value.episodeId);

test("actual completion dates sort both directions without inventing dates or mutating the manager order", () => {
  const source = [
    record("undated-1", { requestedAt: 99999 }),
    record("new", { downloadedAt: 300 }),
    record("undated-2"),
    record("old", { downloadedAt: 100 }),
    record("same", { downloadedAt: 300 }),
    record("invalid", { downloadedAt: NaN }),
  ];
  const snapshot = source.map(item => ({ ...item }));
  source.forEach(Object.freeze); Object.freeze(source);
  assert.deepEqual(ids(sortDownloads(source, "oldest")), ["old", "new", "same", "undated-1", "undated-2", "invalid"]);
  assert.deepEqual(ids(sortDownloads(source, "newest")), ["new", "same", "old", "undated-1", "undated-2", "invalid"]);
  assert.deepEqual(source, snapshot);
  assert.equal(getDownloadDate(source[0]), undefined);
  assert.equal(getDownloadDate(record("zero", { downloadedAt: 0 })), undefined);
  assert.equal(getDownloadDate(record("bad", { downloadedAt: Infinity })), undefined);
});

test("transfer states stay deterministic and requestedAt never becomes a completion date", () => {
  const source = [
    record("done", { downloadedAt: 50 }),
    record("error", { status: "error", requestedAt: 5 }),
    record("queued", { status: "queued", requestedAt: 2 }),
    record("active-new", { status: "downloading", requestedAt: 20 }),
    record("active-old", { status: "downloading", requestedAt: 10 }),
    record("paused", { status: "paused", requestedAt: 1 }),
  ];
  assert.deepEqual(ids(sortDownloads(source, "oldest")), ["active-old", "active-new", "queued", "paused", "error", "done"]);
  assert.deepEqual(ids(sortDownloads(source, "newest")), ["active-new", "active-old", "queued", "paused", "error", "done"]);
  assert.equal(getDownloadDate(source[1]), undefined);
  const rows = buildDownloadRows(source, "oldest", "off", {}).rows;
  assert.deepEqual(rows.filter(row => row.kind === "heading").map(row => row.title), ["Transfers", "Ready to play"]);
});

test("publisher grouping joins only real matching metadata and keeps unknown publishers in separate podcast groups", () => {
  const source = [
    record("a", { podcastId: "one", downloadedAt: 10 }),
    record("b", { podcastId: "two", downloadedAt: 20 }),
    record("c", { podcastId: "three", downloadedAt: 30 }),
    record("d", { podcastId: "four", downloadedAt: 40 }),
  ];
  const library = {
    one: { title: "First podcast", publisher: "Network Studios" },
    two: { title: "Second podcast", publisher: " network   studios " },
    three: { title: "Third podcast" },
    four: { title: "Fourth podcast", publisher: " " },
  };
  const result = buildDownloadRows(source, "oldest", "publisher", library);
  const groups = result.rows.filter(row => row.kind === "heading");
  assert.equal(groups.length, 3);
  assert.equal(groups[0].title, "Network Studios");
  assert.equal(groups[0].detail, "2 podcasts · 2 episodes");
  assert.deepEqual(groups.slice(1).map(row => row.title), ["Third podcast", "Fourth podcast"]);
  assert.notEqual(groups[1].key, groups[2].key);
  assert.equal(result.hasMissingPublisher, true);
  assert.deepEqual(result.rows.filter(row => row.kind === "download").map(row => row.record.episodeId), ["a", "b", "c", "d"]);
});

test("podcast grouping uses identity rather than colliding titles and undated hints count completed items only", () => {
  const source = [record("a", { podcastId: "one" }), record("b", { podcastId: "two" }), record("c", { podcastId: "three", status: "queued" })];
  const library = { one: { title: "Same title", publisher: "Author" }, two: { title: "Same title", publisher: "Author" } };
  const result = buildDownloadRows(source, "oldest", "podcast", library);
  const groups = result.rows.filter(row => row.kind === "heading" && row.level === "group");
  assert.equal(groups.length, 3);
  assert.equal(new Set(groups.map(row => row.key)).size, 3);
  assert.equal(result.undatedCount, 2);
  assert.equal(getPodcastMetadata(source[0], library).title, "Same title");
  assert.equal(getPodcastMetadata(source[2], library).title, "Podcast unavailable");
  assert.equal(buildDownloadRows([record("dated", { downloadedAt: 10 })], "oldest", "off", {}).undatedCount, 0);
});
