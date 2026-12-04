const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-typescript.cjs");
const clone = value => JSON.parse(JSON.stringify(value));
const KEYS = { DOWNLOADS: "downloads", PLAYBACK: "playback", PINS: "pins", LIBRARY: "library" };
function manager(initial, options = {}) {
  const data = clone(initial);
  const writes = [];
  let transfers = 0;
  const requests = [];
  const files = new Set(["file:///test/podstacker/p_e.mp3"]);
  const fs = {
    documentDirectory: "file:///test/",
    async getInfoAsync(uri) { return { exists: uri.endsWith("/") || files.has(uri) }; },
    async makeDirectoryAsync() {},
    async deleteAsync(uri) { files.delete(uri); },
    async readDirectoryAsync() { return [...files].map(uri => uri.split("/").at(-1)); },
    createDownloadResumable(url, uri, _options, progress) {
      const request={url,uri,progress}; requests.push(request);
      return {
        async downloadAsync() {
          transfers++;
          files.add(uri);
          if(options.transfer)return options.transfer(request,transfers);
          progress({ totalBytesWritten: 100, totalBytesExpectedToWrite: 100 });
          return { uri };
        },
        async pauseAsync() {},
      };
    },
  };
  const api = load("src/state/downloads.ts", {
    "expo-file-system/legacy": fs,
    "./pinStore": { getAllPins: async () => clone(data.pins ?? {}), mutatePins: async fn => fn(clone(data.pins ?? {})) },
    "../lib/downloadTransport": load("src/lib/downloadTransport.ts"),
    "../lib/storage": {
      KEYS,
      async readJsonStrict(key, fallback) { return clone(data[key] ?? fallback); },
      async readJson(key, fallback) { return clone(data[key] ?? fallback); },
      async writeJson(key, value) { data[key] = clone(value); writes.push(key); },
    },
  });
  return { api, data, files, writes, requests, get transfers() { return transfers; } };
}

test("deleting dependent episode audio is blocked and preserves Pins, subscriptions and resume data", async () => {
  const f = manager({
    downloads: { "p:e": { episodeId: "p:e", podcastId: "p", status: "done", audioUrl: "url", progress: 1 } },
    playback: { "p:e": { positionSeconds: 120, durationSeconds: 600 } },
    pins: { p: [{ id: "pin", podcastId: "p", episodeId: "p:e", positionSeconds: 30, endSeconds: 40, note: "Keep me" }] },
    PIN_PLAYBACK: { pin: 4 },
    library: { p: { title: "Subscribed" } },
  });
  const pins = clone(f.data.pins);
  await assert.rejects(f.api.deleteDownload("p:e"), /Pins/);
  assert.ok(f.api.getDownload("p:e"));
  assert.equal(f.files.has("file:///test/podstacker/p_e.mp3"), true);
  assert.deepEqual(f.data.pins, pins);
  assert.deepEqual(f.data.PIN_PLAYBACK, { pin: 4 });
  assert.equal(f.data.library.p.title, "Subscribed");
  assert.equal(f.data.playback["p:e"].positionSeconds, 120);
  assert.ok(!f.writes.includes("pins") && !f.writes.includes("PIN_PLAYBACK"));
});

test("a completed download updates transfer state without changing playback state", async () => {
  const f = manager({ downloads: {}, playback: { existing: { positionSeconds: 50 } }, PIN_PLAYBACK: { pin: 2 } });
  const playbackBefore = clone(f.data.playback);
  const done = new Promise(resolve => {
    const unsubscribe = f.api.subscribeDownloads(() => {
      if (f.api.getDownload("new")?.status === "done") { unsubscribe(); resolve(); }
    });
  });
  await f.api.enqueueDownload("p", { id: "new", podcastId: "p", title: "New", audioUrl: "https://audio/new" }, "art");
  await done;
  assert.equal(f.api.getDownload("new").status, "done");
  assert.deepEqual(f.data.playback, playbackBefore);
  assert.deepEqual(f.data.PIN_PLAYBACK, { pin: 2 });
  assert.ok(f.writes.every(key => key === "downloads"));
});

test("the shared queue downloads country previews without subscribing and retains offline metadata", async () => {
  const preview = {
    id: "apple:123", title: "Sport aus Deutschland", publisher: "Verlag", artworkUrl: "https://art/show.jpg",
    feedUrl: "https://feeds.example.de/sport.xml", source: "apple", language: "de", addedAt: 1,
  };
  const episode = {
    id: "apple:123:spiel", podcastId: preview.id, title: "Das Spiel", audioUrl: "https://audio/spiel.mp3",
    pubDate: "2026-11-09T10:00:00Z", durationSeconds: 1200,
  };
  const f = manager({ downloads: {}, library: { keep: { title: "Existing subscription" } }, pins: { keep: ["pin"] } });
  const completed = new Promise(resolve => {
    const unsubscribe = f.api.subscribeDownloads(() => {
      if (f.api.getDownload(episode.id)?.status === "done") { unsubscribe(); resolve(); }
    });
  });
  await f.api.enqueueDownload(preview.id, episode, preview.artworkUrl, preview);
  await completed;
  const record = f.data.downloads[episode.id];
  assert.equal(record.podcastTitle, preview.title);
  assert.equal(record.podcastPublisher, preview.publisher);
  assert.equal(record.podcastArtwork, preview.artworkUrl);
  assert.equal(record.podcastFeedUrl, preview.feedUrl);
  assert.equal(record.podcastSource, preview.source);
  assert.equal(record.podcastLanguage, "de");
  assert.equal(record.episodeTitle, episode.title);
  assert.equal(record.pubDate, episode.pubDate);
  assert.equal(record.durationSeconds, 1200);
  assert.match(f.api.getPlaybackUri(episode.id, episode.audioUrl), /^file:\/\/\/test\/podstacker\//);
  assert.deepEqual(Object.keys(f.data.library), ["keep"]);
  assert.deepEqual(f.data.pins, { keep: ["pin"] });
  assert.ok(f.writes.every(key => key === "downloads"));
});

test("new records receive optional request/completion dates without changing playback storage", async () => {
  const f = manager({ downloads: {}, playback: { keep: { positionSeconds: 12 } }, PIN_PLAYBACK: { pin: 3 } });
  const before = Date.now();
  const done = new Promise(resolve => {
    const unsubscribe = f.api.subscribeDownloads(() => {
      if (f.api.getDownload("timed")?.status === "done") { unsubscribe(); resolve(); }
    });
  });
  await f.api.enqueueDownload("p", { id: "timed", podcastId: "p", title: "Timed", audioUrl: "url" });
  await done;
  const item = f.api.getDownload("timed");
  assert.ok(item.requestedAt >= before && item.requestedAt <= Date.now());
  assert.ok(item.downloadedAt >= item.requestedAt && item.downloadedAt <= Date.now());
  assert.equal(f.data.downloads.timed.downloadedAt, item.downloadedAt);
  assert.deepEqual(f.data.playback, { keep: { positionSeconds: 12 } });
  assert.deepEqual(f.data.PIN_PLAYBACK, { pin: 3 });
});

test("legacy completed records remain undated and existing timestamps survive a resume", async () => {
  const f = manager({ downloads: {
    legacy: { episodeId: "legacy", podcastId: "p", status: "done", audioUrl: "old", progress: 1 },
    resumed: { episodeId: "resumed", podcastId: "p", status: "paused", audioUrl: "url", progress: 0.3, requestedAt: 111, downloadedAt: 222 },
  } });
  await new Promise(setImmediate);
  assert.equal(f.api.getDownload("legacy").requestedAt, undefined);
  assert.equal(f.api.getDownload("legacy").downloadedAt, undefined);
  const done = new Promise(resolve => {
    const unsubscribe = f.api.subscribeDownloads(() => {
      if (f.api.getDownload("resumed")?.status === "done") { unsubscribe(); resolve(); }
    });
  });
  await f.api.resumeDownload("resumed");
  await done;
  assert.equal(f.api.getDownload("resumed").requestedAt, 111);
  assert.equal(f.api.getDownload("resumed").downloadedAt, 222);
  assert.equal(f.data.downloads.legacy.downloadedAt, undefined);
});

test("bulk deletion waits for player release, fences local URI reuse, and preserves saved pins", async () => {
 const f=manager({downloads:{"p:e":{episodeId:"p:e",podcastId:"p",status:"done",audioUrl:"remote",progress:1}},pins:{p:[{id:"keep"}]},PIN_PLAYBACK:{keep:3}});
 await new Promise(setImmediate);
 let finish;const pending=f.api.clearAllDownloads(()=>new Promise(resolve=>{finish=resolve;}));
 await new Promise(setImmediate);
 assert.equal(f.api.getPlaybackUri("p:e","remote"),"remote");
 assert.equal(f.api.getDownload("p:e"),undefined);
 assert.equal(f.files.has("file:///test/podstacker/p_e.mp3"),true);
 finish();await pending;
 assert.equal(f.files.size,0);assert.deepEqual(f.api.getAllDownloads(),{});assert.deepEqual(f.data.downloads,{});
 assert.equal(f.data.pins.p[0].id,"keep");assert.equal(f.data.PIN_PLAYBACK.keep,3);
});
test("library removal can retain real show metadata in existing downloads", async () => {
 const f=manager({downloads:{"p:e":{episodeId:"p:e",podcastId:"p",status:"done",audioUrl:"remote",progress:1}}});
 await f.api.retainDownloadMetadata({p:{title:"Keep show title",publisher:"Author",artworkUrl:"art"}});
 assert.equal(f.api.getDownload("p:e").podcastTitle,"Keep show title");assert.equal(f.data.downloads["p:e"].podcastPublisher,"Author");
});

test("concurrent requests for one episode still start only one download", async () => {
 const f=manager({downloads:{},library:{p:{title:"Show"}}});
 const ep={id:"same",podcastId:"p",title:"Episode",audioUrl:"url"};
 await Promise.all([f.api.enqueueDownload("p",ep),f.api.enqueueDownload("p",ep)]);
 await new Promise(setImmediate);
 assert.equal(f.transfers,1);assert.equal(Object.keys(f.api.getAllDownloads()).length,1);
});

const flush=()=>new Promise(setImmediate);
async function expectStatus(f,id,status) {
 for(let i=0;i<40&&f.api.getDownload(id)?.status!==status;i++)await flush();
 assert.equal(f.api.getDownload(id)?.status,status);
}
const oldBkUrl="http://dts.podtrac.com/redirect.mp3/feeds.soundcloud.com/stream/bk.mp3?track=keep";
test("cached failed BK downloads retry over HTTPS once without rewriting IDs, feed URLs or saved playback",async()=>{
 const initial={downloads:{bk:{episodeId:"bk",podcastId:"p",episodeTitle:"BK",audioUrl:oldBkUrl,status:"error",progress:0,requestedAt:123,podcastTitle:"World News with BK"}},library:{p:{id:"p"}},playback:{bk:{positionSeconds:17}},pins:{p:[{id:"pin",note:"keep",episodeId:"bk"}]},PIN_PLAYBACK:{pin:4}};
 const f=manager(initial);await flush();
 await Promise.all([f.api.retryDownload("bk"),f.api.retryDownload("bk")]);await expectStatus(f,"bk","done");
 assert.equal(f.transfers,1);assert.equal(f.requests.length,1);
 assert.equal(f.requests[0].url,oldBkUrl.replace("http:","https:"));
 assert.equal(f.api.getDownload("bk").audioUrl,oldBkUrl);
 assert.equal(f.api.getDownload("bk").requestedAt,123);
 assert.equal(f.api.getDownload("bk").podcastTitle,"World News with BK");
 for(const key of ["library","playback","pins","PIN_PLAYBACK"])assert.deepEqual(f.data[key],initial[key]);
 assert.ok(f.writes.every(key=>key==="downloads"));
});
test("retry replaces failed native task, clears error, and ignores the old task's late progress",async()=>{
 let finish;
 const f=manager({downloads:{}},{transfer:async(request,attempt)=>{
  if(attempt===1)throw Error("Audio server returned HTTP 503");
  return new Promise(resolve=>{finish=()=>resolve({uri:request.uri,status:200,headers:{"content-type":"audio/mpeg"}});});
 }});
 await f.api.enqueueDownload("p",{id:"retry",podcastId:"p",title:"Retry",audioUrl:oldBkUrl});await expectStatus(f,"retry","error");
 assert.match(f.api.getDownload("retry").errorMessage,/HTTP 503/);
 const original=f.api.getDownload("retry");
 await f.api.retryDownload("retry");await expectStatus(f,"retry","downloading");
 assert.equal(f.requests.length,2);assert.notEqual(f.api.getDownload("retry"),original);
 assert.equal(f.api.getDownload("retry").errorMessage,undefined);
 f.requests[0].progress({totalBytesWritten:99,totalBytesExpectedToWrite:100});
 assert.equal(f.api.getDownload("retry").progress,0);
 finish();await expectStatus(f,"retry","done");
 assert.equal(f.api.getDownload("retry").progress,1);
});
test("server error bodies never become playable completed downloads",async()=>{
 for(const response of [{status:404,headers:{}},{status:200,headers:{"content-type":"text/html"}}]) {
  const f=manager({downloads:{}},{transfer:async request=>({uri:request.uri,...response})});
  await f.api.enqueueDownload("p",{id:"bad",podcastId:"p",title:"Bad",audioUrl:"https://audio/bad"});await expectStatus(f,"bad","error");
  assert.equal(f.api.isEpisodeDownloaded("bad"),false);
  assert.equal(f.api.getDownload("bad").downloadedAt,undefined);
  assert.equal(f.api.getPlaybackUri("bad","remote"),"remote");
  assert.ok(f.data.downloads.bad.errorMessage);
 }
});
test("retry respects the two-transfer limit, queues once and never restarts completed audio",async()=>{
 const finish={};
 const f=manager({downloads:{failed:{episodeId:"failed",podcastId:"p",audioUrl:oldBkUrl,status:"error",progress:0},done:{episodeId:"done",podcastId:"p",audioUrl:"done",status:"done",progress:1}}},{transfer:request=>new Promise(resolve=>{finish[request.url]=()=>resolve({uri:request.uri,status:200});})});
 await flush();
 for(const id of ["one","two"])await f.api.enqueueDownload("p",{id,podcastId:"p",title:id,audioUrl:id});
 await Promise.all([f.api.retryDownload("failed"),f.api.retryDownload("failed"),f.api.retryDownload("done")]);
 assert.equal(f.transfers,2);assert.equal(f.api.getDownload("failed").status,"queued");
 finish.one();await expectStatus(f,"failed","downloading");assert.equal(f.transfers,3);
 finish.two();finish[oldBkUrl.replace("http:","https:")]();await expectStatus(f,"failed","done");
 assert.equal(f.api.getDownload("done").audioUrl,"done");
});
test("retry cannot restore a download after Delete all downloads",async()=>{
 const f=manager({downloads:{failed:{episodeId:"failed",podcastId:"p",audioUrl:oldBkUrl,status:"error",progress:0}}});
 await flush();let finish;
 const clearing=f.api.clearAllDownloads(()=>new Promise(resolve=>{finish=resolve;}));await flush();
 const retry=f.api.retryDownload("failed");finish();await Promise.all([clearing,retry]);
 assert.deepEqual(f.api.getAllDownloads(),{});assert.equal(f.transfers,0);
});
test("unknown transfer lengths keep progress bounded and completion still requires a response",async()=>{
 let finish;
 const f=manager({downloads:{}},{transfer:request=>new Promise(resolve=>{finish=()=>resolve({uri:request.uri,status:200});})});
 await f.api.enqueueDownload("p",{id:"length",podcastId:"p",title:"Length",audioUrl:"url"});await expectStatus(f,"length","downloading");
 const request=f.requests[0];
 for(const total of [0,-1]){request.progress({totalBytesWritten:100,totalBytesExpectedToWrite:total});assert.equal(f.api.getDownload("length").progress,0);}
 request.progress({totalBytesWritten:200,totalBytesExpectedToWrite:100});
 assert.equal(f.api.getDownload("length").progress,1);assert.equal(f.api.isEpisodeDownloaded("length"),false);
 finish();await expectStatus(f,"length","done");
});

test("Pin recovery retries a failed existing record through the normal queue",async()=>{
 const f=manager({downloads:{"p:e":{episodeId:"p:e",podcastId:"p",episodeTitle:"Recover",audioUrl:"https://audio/recover",status:"error",progress:0}},pins:{p:[{id:"pin",podcastId:"p",episodeId:"p:e",note:"keep"}]},PIN_PLAYBACK:{pin:3}});
 await flush();await f.api.repairDownload("p:e");await expectStatus(f,"p:e","done");assert.equal(f.transfers,1);assert.equal(f.data.pins.p[0].note,"keep");assert.equal(f.data.PIN_PLAYBACK.pin,3);
});
test("Pin recovery resumes a paused partial download instead of leaving Get inert",async()=>{
 const f=manager({downloads:{"p:e":{episodeId:"p:e",podcastId:"p",episodeTitle:"Recover",audioUrl:"https://audio/recover",status:"paused",progress:0.5}}});await flush();await f.api.repairDownload("p:e");await expectStatus(f,"p:e","done");assert.equal(f.transfers,1);
});
