const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-typescript.cjs");
const rawBook = (id = "170") => ({
 id, title: "A Real Catalog Recording", description: "<p>A &amp; B.</p>", language: "English",
 url_librivox: "http://librivox.org/a-real-recording/", url_rss: "http://librivox.org/rss/" + id,
 url_iarchive: "http://archive.org/details/real_catalog_170_librivox",
 authors: [{ first_name: "First", last_name: "Author" }], totaltimesecs: "3600", num_sections: "2",
 coverart_jpg: "http://archive.org/download/real_catalog_170_librivox/cover.jpg",
 genres: [{ id: "36", name: "History" }],
 sections: [
 { id: "9002", section_number: "2", title: "Second", playtime: "00:20:00", listen_url: "http://www.archive.org/download/real_catalog_170_librivox/02.mp3", readers: [{ reader_id: "2", display_name: "Reader Two" }] },
 { id: "9001", section_number: "1", title: "First", playtime: "00:40:00", listen_url: "https://archive.org/download/real_catalog_170_librivox/01.mp3", readers: [{ reader_id: "1", display_name: "Reader One" }] },
 ],
});
function api() { return load("src/lib/librivox.ts"); }
async function withFetch(handler, run) {
 const previous = global.fetch; global.fetch = handler;
 try { await run(); } finally { global.fetch = previous; }
}
function response(books, status = 200) { return { ok: status >= 200 && status < 300, status, json: async () => ({ books }) }; }
test("LibriVox metadata preserves source IDs and gives chapter-specific isolated IDs, source durations and narrator credits", () => {
 const book = api().normalizeAudiobook(rawBook());
 assert.equal(book.id, "170"); assert.equal(book.source, "librivox"); assert.equal(book.durationSeconds, 3600);
 assert.equal(book.chapters[0].id, "librivox:book:170:chapter:9001"); assert.equal(book.chapters[0].index, 0);
 assert.equal(book.chapters[0].durationSeconds, 2400); assert.equal(book.chapters[1].durationSeconds, 1200);
 assert.equal(book.chapters[1].audioUrl, "https://www.archive.org/download/real_catalog_170_librivox/02.mp3");
 assert.deepEqual(book.narrators, ["Reader One", "Reader Two"]); assert.deepEqual(book.authors, ["First Author"]);
 assert.equal(book.description, "A & B."); assert.equal(book.archiveId, "real_catalog_170_librivox");
});
test("unfinished projects and unsafe URLs are never presented as playable books", () => {
 const lib = api();
 assert.equal(lib.normalizeAudiobook({ ...rawBook(), url_librivox: "", sections: [] }), undefined);
 assert.equal(lib.normalizeAudiobook({ ...rawBook(), sections: [{ id: "x", listen_url: null }] }), undefined);
 for (const url of ["http://unverified.example/book.mp3", "javascript:alert(1)", "file:///audio.mp3", "http://archive.org.evil.example/a", "https://user@archive.org/a"]) assert.equal(lib.secureCatalogUrl(url), undefined);
 assert.equal(lib.secureCatalogUrl("http://ia800001.us.archive.org/file.mp3"), "https://ia800001.us.archive.org/file.mp3");
});
test("missing durations, readers, covers and language stay missing instead of becoming fabricated data", () => {
 const raw = rawBook(); delete raw.totaltimesecs; delete raw.totaltime; delete raw.coverart_jpg; delete raw.language;
 raw.sections.forEach(section => { delete section.playtime; delete section.readers; });
 const book = api().normalizeAudiobook(raw);
 assert.equal(book.durationSeconds, undefined); assert.equal(book.coverUrl, undefined); assert.equal(book.language, undefined);
 assert.deepEqual(book.narrators, []); assert.equal(book.chapters[0].durationSeconds, undefined);
});
test("catalog searches use official prefix/surname filtering and 1-based paged offsets with no credentials", async () => {
 const calls = [], lib = api();
 await withFetch(async url => { calls.push(String(url)); return response([rawBook()]); }, async () => {
  await lib.searchAudiobooks("Pride", "title", 2);
  const url = new URL(calls[0]);
  assert.equal(url.origin, "https://librivox.org"); assert.equal(url.searchParams.get("title"), "^Pride");
  assert.equal(url.searchParams.get("offset"), "20"); assert.equal(url.searchParams.get("limit"), "20");
  assert.equal(url.searchParams.get("extended"), "1"); assert.equal(url.searchParams.get("coverart"), "1");
  assert.equal(url.searchParams.get("key"), null);
 });
 assert.equal(lib.narratorSearchSupported, false); await assert.rejects(lib.searchAudiobooks("Reader", "narrator"), /does not support narrator/);
});
test("an author full-name search can fall back to the source's supported surname filter", async () => {
 const calls = [], lib = api();
 await withFetch(async url => { calls.push(new URL(String(url)).searchParams.get("author")); return response(calls.length === 1 ? [] : [rawBook()]); }, async () => {
  assert.equal((await lib.searchAudiobooks("First Author", "author")).length, 1);
 });
 assert.deepEqual(calls, ["First Author", "Author"]);
});
test("categories are derived from actual source genre metadata and browse passes those exact names", async () => {
 const calls = [], lib = api();
 await withFetch(async url => { calls.push(new URL(String(url))); return response([rawBook()]); }, async () => {
  assert.deepEqual(await lib.getAudiobookCategories(), [{ id: "History", name: "History" }]);
  await lib.browseAudiobooks("History", 1);
 });
 assert.equal(calls[0].searchParams.get("fields"), "{id,title,genres,url_librivox}");
 assert.equal(calls[1].searchParams.get("genre"), "History");
});
test("404 is an empty result, errors remain visible, cancelled searches do not make a request", async () => {
 await withFetch(async () => response([], 404), async () => assert.deepEqual(await api().searchAudiobooks("absent", "title"), []));
 await withFetch(async () => response([], 429), async () => await assert.rejects(api().searchAudiobooks("busy", "title"), /too many requests/));
 let calls = 0; const controller = new AbortController(); controller.abort();
 await withFetch(async () => { calls++; return response([]); }, async () => await assert.rejects(api().searchAudiobooks("", "title", 1, controller.signal), { name: "AbortError" }));
 assert.equal(calls, 0);
});
test("book detail reuses a recent official result instead of repeating catalog requests", async () => {
 let calls = 0; const lib = api();
 await withFetch(async () => { calls++; return response([rawBook()]); }, async () => {
  const book = (await lib.searchAudiobooks("", "title"))[0]; assert.equal((await lib.getAudiobook(book.id)).id, book.id);
 });
 assert.equal(calls, 1);
});

test("missing chapter audio preserves source numbering and available chapter counts remain honest", () => {
 const raw = rawBook(); raw.sections[1].listen_url = null;
 const book = api().normalizeAudiobook(raw);
 assert.equal(book.chapters.length, 1);
 assert.equal(book.chapters[0].index, 1);
 assert.equal(book.chapters[0].id, "librivox:book:170:chapter:9002");
 assert.equal(book.chapterCount, 2);
 delete raw.num_sections;
 assert.equal(api().normalizeAudiobook(raw).chapterCount, 2);
});
test("zero-based section numbers use one consistent source indexing convention", () => {
 const raw = rawBook(); raw.sections[1].section_number = "0";
 raw.sections[0].section_number = "1";
 const book = api().normalizeAudiobook(raw);
 assert.deepEqual(book.chapters.map(chapter => chapter.index), [0, 1]);
});


test("partial chapter availability never turns an available subset into a fabricated whole-book duration",()=>{
 const raw=rawBook(); delete raw.totaltimesecs; delete raw.totaltime;
 raw.sections[0].listen_url=null;
 const partial=api().normalizeAudiobook(raw);
 assert.equal(partial.chapters.length,1);assert.equal(partial.chapterCount,2);assert.equal(partial.durationSeconds,undefined);
 raw.totaltimesecs=3600;assert.equal(api().normalizeAudiobook(raw).durationSeconds,3600);
});
