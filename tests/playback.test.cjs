const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-typescript.cjs");
const { PlaybackController } = load("src/state/playbackController.ts");
const podcast = { id: "p", title: "Podcast", feedUrl: "feed", source: "apple", addedAt: 1 };
const episode = { id: "e", podcastId: "p", title: "Episode", audioUrl: "https://audio/e" };
const pin = { id: "pin", podcastId: "p", episodeId: "e", positionSeconds: 30, endSeconds: 40, title: "Moment", note: "", createdAt: 1 };
const clone = value => JSON.parse(JSON.stringify(value));
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture(initial = {}, completion, podcasts) {
  const data = clone(initial);
  const writes = [];
  const storage = {
    async readJson(key, fallback) { return clone(data[key] ?? fallback); },
    async writeJson(key, value) { data[key] = clone(value); writes.push([key, clone(value)]); },
  };
  const players = [];
  const factory = {
    configurations: 0,
    async configure() { this.configurations++; },
    create(uri, clip) {
      const listeners = new Set();
      const commands = new Set();
      const player = {
        uri, clip, disposed: false, controlsCalled: 0, plays: 0, commandSubscriptions: 0, commandUnsubscribes: 0,
        value: { loaded: true, playing: false, position: 0, duration: clip ? clip.end - clip.start : 600, finished: false },
        load() { this.emit({}); },
        status() { return { ...this.value }; },
        subscribe(listener) { this.savedListener = listener; listeners.add(listener); return () => listeners.delete(listener); },
        subscribeCommands(listener) { this.savedCommandListener=listener; this.commandSubscriptions++;commands.add(listener);return()=>{this.commandUnsubscribes++;commands.delete(listener);}; },
        command(value) {commands.forEach(listener=>listener(value));},
        emit(patch) { Object.assign(this.value, patch); listeners.forEach(listener => listener(this.status())); },
        play() { this.plays++; this.emit({ playing: true, finished: false }); },
        pause() { this.emit({ playing: false }); },
        async seek(position) { this.emit({ position, finished: false }); },
        controls() { this.controlsCalled++; },
        dispose() { this.disposed = true; this.value.playing = false; listeners.clear(); commands.clear(); },
      };
      players.push(player);
      return player;
    },
  };
  return { controller: new PlaybackController(factory, storage, completion, podcasts), factory, storage, data, writes, players };
}

test("episode -> same episode pin -> episode retains separate resume positions and local URI", async () => {
  const f = fixture({
    "podstacker.playback.v1": { e: { positionSeconds: 120, durationSeconds: 600, updatedAt: 1 } },
    PIN_PLAYBACK: { pin: 4 },
  });
  await f.controller.play(podcast, episode, "file:///existing.mp3");
  assert.equal(f.controller.getSnapshot().positionSeconds, 120);
  await f.controller.playPin(podcast, episode, "file:///existing.mp3", pin);
  assert.equal(f.controller.getSnapshot().positionSeconds, 4);
  assert.equal(f.controller.getSnapshot().durationSeconds, 10);
  f.players.at(-1).emit({ position: 6 });
  await flush();
  assert.equal(f.data.PIN_PLAYBACK.pin, 6);
  assert.equal(f.data["podstacker.playback.v1"].e.positionSeconds, 120);
  await f.controller.play(podcast, episode, "file:///existing.mp3");
  assert.equal(f.controller.getSnapshot().positionSeconds, 120);
  assert.equal(f.controller.getSnapshot().pin, null);
  assert.ok(f.players.slice(0, -1).every(player => player.disposed));
  assert.equal(f.players.at(-1).uri, "file:///existing.mp3");
  assert.equal(f.factory.configurations, 1);
  await f.controller.release();
});

test("pin queue advances once and final clip stays bounded after completion and replay", async () => {
  const f = fixture();
  const second = { ...pin, id: "pin2", positionSeconds: 50, endSeconds: 60 };
  f.controller.setPinQueue([pin, second].map(item => ({ podcast, episode, uri: "file:///e", pin: item })));
  await f.controller.playPin(podcast, episode, "file:///e", pin);
  f.players[0].emit({ position: 10, finished: true, playing: false });
  f.players[0].emit({ position: 10, finished: true, playing: false });
  await flush(); await flush();
  assert.equal(f.players.length, 2);
  assert.equal(f.controller.getSnapshot().pin.id, "pin2");
  f.players[1].emit({ position: 10, finished: true, playing: false });
  await flush();
  assert.equal(f.controller.getSnapshot().pin.id, "pin2");
  assert.equal(f.controller.getSnapshot().playing, false);
  assert.equal(f.data.PIN_PLAYBACK.pin2, undefined);
  assert.equal(f.data["podstacker.playback.v1"], undefined);
  await f.controller.resume();
  assert.equal(f.controller.getSnapshot().positionSeconds, 0);
  assert.equal(f.controller.getSnapshot().pin.id, "pin2");
  assert.equal(f.controller.getSnapshot().playing, true);
  await f.controller.release();
});

test("late progress writes cannot resurrect completed pin progress", async () => {
  const f = fixture();
  await f.controller.playPin(podcast, episode, "uri", pin);
  f.players[0].emit({ position: 9 });
  f.players[0].emit({ position: 10, finished: true, playing: false });
  await f.controller.pause();
  await flush();
  assert.equal(f.data.PIN_PLAYBACK.pin, undefined);
  await f.controller.release();
});

test("pin app seeks/skips are clipped to the pin timeline", async () => {
  const f = fixture();
  await f.controller.playPin(podcast, episode, "uri", pin);
  await f.controller.skipBackward(999);
  assert.equal(f.players[0].value.position, 0);
  await f.controller.skipForward(5);
  assert.equal(f.players[0].value.position, 5);
  await f.controller.seekTo(999);
  assert.equal(f.players[0].value.position, 10);
  await f.controller.release();
});

test("release while configuration is pending cancels delayed autoplay", async () => {
  const f = fixture();
  let configure;
  f.factory.configure = () => new Promise(resolve => { configure = resolve; });
  const pending = f.controller.play(podcast, episode, "uri");
  await flush();
  await f.controller.release();
  configure();
  await pending;
  assert.equal(f.players.length, 0);
  assert.equal(f.controller.getSnapshot().episode, null);
});

test("rapid play requests keep only the latest source", async () => {
  const f = fixture();
  const first = f.controller.play(podcast, episode, "first");
  const second = f.controller.play(podcast, { ...episode, id: "second" }, "second");
  await Promise.all([first, second]);
  assert.equal(f.players.length, 1);
  assert.equal(f.players[0].uri, "second");
  await f.controller.release();
});

test("pause during load prevents autoplay and release disposes load listeners", async () => {
  const f = fixture();
  const create = f.factory.create.bind(f.factory);
  f.factory.create = (...args) => {
    const player = create(...args);
    player.value.loaded = false;
    return player;
  };
  const pending = f.controller.play(podcast, episode, "uri");
  await flush();
  await f.controller.pause();
  f.players[0].emit({ loaded: true });
  await pending;
  assert.equal(f.players[0].plays, 0);
  await f.controller.resume();
  assert.equal(f.players[0].plays, 1);
  await f.controller.release();
  assert.equal(f.players[0].disposed, true);
});

test("stale native status cannot replace current mode/progress", async () => {
  const f = fixture();
  await f.controller.play(podcast, episode, "episode");
  const first = f.players[0];
  await f.controller.playPin(podcast, episode, "pin", pin);
  first.savedListener({ ...first.value, position: 500, playing: true });
  assert.equal(f.controller.getSnapshot().pin.id, pin.id);
  assert.equal(f.controller.getSnapshot().positionSeconds, 0);
  await f.controller.release();
});

test("old endpoint events during deferred replay seek cannot complete or advance replay", async () => {
  const f = fixture();
  await f.controller.playPin(podcast, episode, "uri", pin);
  const player = f.players[0];
  player.emit({ position: 10, playing: false, finished: true });
  await flush();
  let finishSeek;
  player.seek = position => new Promise(resolve => {
    finishSeek = () => { player.emit({ position, finished: false }); resolve(); };
  });
  const replay = f.controller.resume();
  player.emit({ position: 10, playing: false, finished: true });
  finishSeek();
  await replay;
  assert.equal(f.controller.getSnapshot().positionSeconds, 0);
  assert.equal(f.controller.getSnapshot().playing, true);
  assert.equal(f.players.length, 1);
  await f.controller.release();
});

test("pause while completion is being saved prevents queued autoplay", async () => {
  const f = fixture();
  const next = { ...pin, id: "next" };
  f.controller.setPinQueue([pin, next].map(item => ({ podcast, episode, uri: "uri", pin: item })));
  await f.controller.playPin(podcast, episode, "uri", pin);
  await flush();
  const write = f.storage.writeJson;
  let finishWrite;
  f.storage.writeJson = async (key, value) => {
    if (key === "PIN_PLAYBACK" && !Object.hasOwn(value, "pin")) {
      await new Promise(resolve => { finishWrite = resolve; });
    }
    await write(key, value);
  };
  f.players[0].emit({ position: 10, playing: false, finished: true });
  await flush();
  const paused = f.controller.pause();
  finishWrite();
  await paused; await flush();
  assert.equal(f.players.length, 1);
  assert.equal(f.controller.getSnapshot().playing, false);
  await f.controller.release();
});

test("replay while completion save is pending cannot be overridden by auto-next", async () => {
  const f = fixture();
  const next = { ...pin, id: "next" };
  f.controller.setPinQueue([pin, next].map(item => ({ podcast, episode, uri: "uri", pin: item })));
  await f.controller.playPin(podcast, episode, "uri", pin);
  await flush();
  const write = f.storage.writeJson;
  let finishWrite;
  f.storage.writeJson = async (key, value) => {
    if (key === "PIN_PLAYBACK" && !Object.hasOwn(value, "pin")) {
      await new Promise(resolve => { finishWrite = resolve; });
    }
    await write(key, value);
  };
  f.players[0].emit({ position: 10, playing: false, finished: true });
  await flush();
  await f.controller.resume();
  finishWrite();
  await flush(); await flush();
  assert.equal(f.players.length, 1);
  assert.equal(f.controller.getSnapshot().pin.id, pin.id);
  assert.equal(f.controller.getSnapshot().playing, true);
  await f.controller.release();
});

test("remote play at completed endpoint is stopped rather than escaping pin mode", async () => {
  const f = fixture();
  await f.controller.playPin(podcast, episode, "uri", pin);
  f.players[0].emit({ position: 10, playing: false, finished: true });
  await flush();
  f.players[0].emit({ position: 10, playing: true, finished: false });
  assert.equal(f.players[0].value.playing, false);
  assert.equal(f.controller.getSnapshot().pin.id, pin.id);
  await f.controller.release();
});

test("loading a replacement clears outgoing metadata and release cancels the pending load", async () => {
  const f = fixture();
  await f.controller.play(podcast, episode, "first");
  const create = f.factory.create.bind(f.factory);
  f.factory.create = (...args) => {
    const player = create(...args);
    player.value.loaded = false;
    return player;
  };
  const replacement = f.controller.play(podcast, { ...episode, id: "second" }, "second");
  await flush();
  assert.equal(f.controller.getSnapshot().episode, null);
  assert.equal(f.controller.getSnapshot().pin, null);
  await f.controller.release();
  await replacement;
  assert.ok(f.players.at(-1).disposed);
});

test("explicit replay intent follows the latest seek, but Pause cancels that intent", async () => {
  for (const cancel of [false, true]) {
    const f = fixture();
    await f.controller.playPin(podcast, episode, "uri", pin);
    const player = f.players[0];
    player.emit({ position: 10, playing: false, finished: true });
    await flush();
    const seek = player.seek.bind(player);
    let resolveOldSeek;
    player.seek = position => {
      if (position === 0) {
        player.value.position = 0;
        return new Promise(resolve => { resolveOldSeek = resolve; });
      }
      return seek(position);
    };
    const replay = f.controller.resume();
    if (cancel) await f.controller.pause();
    await f.controller.seekTo(5);
    resolveOldSeek();
    await replay;
    assert.equal(f.controller.getSnapshot().positionSeconds, 5);
    assert.equal(f.controller.getSnapshot().playing, !cancel);
    await f.controller.release();
  }
});

test("auto-delete runs only on natural full completion and disposes audio before deleting", async () => {
 const calls=[];
 const f=fixture({}, {shouldDelete:async id=>{calls.push(["policy",id]);return true;},deleteDownload:async id=>{assert.equal(f.players[0].disposed,true);calls.push(["delete",id]);}});
 await f.controller.play(podcast,episode,"file:///e.mp3");
 f.players[0].emit({position:599,playing:true}); await flush(); assert.deepEqual(calls,[]);
 f.players[0].emit({position:600,finished:true,playing:false});
 f.players[0].emit({position:600,finished:true,playing:false});
 await flush();await flush();
 assert.deepEqual(calls,[["policy","e"],["delete","e"]]);
 assert.equal(f.controller.getSnapshot().episode,null);
});
test("disabled policy, pin completion and seeking to the end do not auto-delete audio", async () => {
 for(const mode of ["disabled","pin","seek"]){
  const deleted=[];const f=fixture({}, {shouldDelete:async()=>mode!=="disabled",deleteDownload:async id=>{deleted.push(id);}});
  if(mode==="pin") await f.controller.playPin(podcast,episode,"local",pin); else await f.controller.play(podcast,episode,"local");
  if(mode==="seek")await f.controller.seekTo(600);
  f.players[0].emit({position:mode==="pin"?10:600,finished:true,playing:false});
  await flush();await flush();assert.deepEqual(deleted,[]);await f.controller.release();
 }
});
test("new playback, pause or replay cancels pending auto-delete approval", async () => {
 for(const mode of ["replace","pause","replay"]){
  let decide;const deleted=[];const f=fixture({}, {shouldDelete:()=>new Promise(resolve=>{decide=resolve;}),deleteDownload:async id=>{deleted.push(id);}});
  await f.controller.play(podcast,episode,"local");f.players[0].emit({position:600,finished:true,playing:false});await flush();
  if(mode==="replace")await f.controller.play(podcast,{...episode,id:"next"},"next");
  if(mode==="pause")await f.controller.pause();
  if(mode==="replay")await f.controller.resume();
  decide(true);await flush();await flush();assert.deepEqual(deleted,[]);await f.controller.release();
 }
});
test("bulk download deletion can cancel a source still waiting for configuration", async () => {
 const f=fixture();let configure;f.factory.configure=()=>new Promise(resolve=>{configure=resolve;});
 const pending=f.controller.play(podcast,episode,"local");await flush();
 await f.controller.releaseDownloadedSources(["e"]);configure();await pending;
 assert.equal(f.players.length,0);assert.equal(f.controller.getSnapshot().episode,null);
});

const bookProgressKey="podstacker.audiobooks.playback.v1";
const book={...podcast,id:"librivox:book:11",title:"Book",mediaKind:"audiobook"};
const chapter=(index)=>({...episode,id:"librivox:book:11:chapter:"+index,podcastId:book.id,mediaKind:"audiobook",bookId:"11",chapterIndex:index,audioUrl:"https://audio/book/"+index});
const bookQueue=()=>[0,1].map(index=>({podcast:book,episode:chapter(index),uri:"file:///book-"+index+".mp3"}));
async function waitFor(predicate){for(let i=0;i<30&&!predicate();i++)await flush();assert.ok(predicate());}
test("podcast, audiobook and pin playback retain isolated progress and one audio owner",async()=>{
 const f=fixture({"podstacker.playback.v1":{e:{positionSeconds:120,durationSeconds:600}},[bookProgressKey]:{[chapter(0).id]:{positionSeconds:90,durationSeconds:600}},PIN_PLAYBACK:{pin:4}});
 await f.controller.play(podcast,episode,"podcast");assert.equal(f.controller.getSnapshot().positionSeconds,120);
 await f.controller.playAudiobook(book,chapter(0),"book",bookQueue());assert.equal(f.controller.getSnapshot().positionSeconds,90);
 f.players.at(-1).emit({position:115});await f.controller.pause();
 await f.controller.playPin(podcast,episode,"podcast",pin);assert.equal(f.controller.getSnapshot().positionSeconds,4);
 await f.controller.play(podcast,episode,"podcast");assert.equal(f.controller.getSnapshot().positionSeconds,120);
 assert.equal(f.data[bookProgressKey][chapter(0).id].positionSeconds,115);
 assert.equal(f.data.PIN_PLAYBACK.pin,4);assert.equal(f.factory.configurations,1);
 assert.ok(f.players.slice(0,-1).every(p=>p.disposed));
 await f.controller.release();
});
test("natural audiobook completion advances once through the live URI resolver and never podcast auto-deletes",async()=>{
 const policy=[];const f=fixture({}, {shouldDelete:async()=>{policy.push("policy");return true;},deleteDownload:async()=>policy.push("delete")});
 let secondUri="https://audio/book/1";const q=bookQueue();q[0].resolveUri=async()=>"file:///initial.mp3";q[1].resolveUri=async()=>secondUri;
 await f.controller.playAudiobook(book,chapter(0),"fallback",q);assert.equal(f.players[0].uri,"file:///initial.mp3");
 secondUri="file:///downloaded-after-play.mp3";
 f.players[0].emit({position:600,finished:true,playing:false});f.players[0].emit({position:600,finished:true,playing:false});
 await waitFor(()=>f.players.length===2);assert.equal(f.players[1].uri,secondUri);assert.equal(f.controller.getSnapshot().episode.id,chapter(1).id);
 f.players[1].emit({position:600,finished:true,playing:false});await flush();await flush();
 assert.equal(f.players.length,2);assert.equal(f.controller.getSnapshot().playing,false);assert.deepEqual(policy,[]);
 assert.equal(f.data[bookProgressKey][chapter(0).id].positionSeconds,600);
 await f.controller.resume();assert.equal(f.controller.getSnapshot().positionSeconds,0);assert.equal(f.controller.getSnapshot().playing,true);
 await f.controller.release();
});
test("a newer podcast selection wins over an audiobook's pending initial URI lookup",async()=>{
 const f=fixture();let resolveUri;const q=bookQueue();q[0].resolveUri=()=>new Promise(resolve=>{resolveUri=resolve;});
 const pending=f.controller.playAudiobook(book,chapter(0),"fallback",q);await waitFor(()=>!!resolveUri);
 await f.controller.play(podcast,episode,"new-podcast");resolveUri("file:///late-book.mp3");await pending;
 assert.equal(f.players.length,1);assert.equal(f.players[0].uri,"new-podcast");assert.equal(f.controller.getSnapshot().episode.id,episode.id);
 await f.controller.release();
});
test("pause or release during audiobook URI lookup prevents delayed autoplay",async()=>{
 for(const action of ["pause","release"]){const f=fixture();let resolveUri;const q=bookQueue();q[0].resolveUri=()=>new Promise(resolve=>{resolveUri=resolve;});
 const pending=f.controller.playAudiobook(book,chapter(0),"fallback",q);await waitFor(()=>!!resolveUri);
 await f.controller[action]();resolveUri("file:///book.mp3");await pending;
 assert.equal(f.controller.getSnapshot().playing,false);assert.ok(f.players.every(p=>p.plays===0));
 if(action==="release")assert.equal(f.players.length,0);await f.controller.release();}
});
test("a newer selection cancels a pending chapter-transition URI resolver",async()=>{
 const f=fixture();let resolveNext;const q=bookQueue();q[1].resolveUri=()=>new Promise(resolve=>{resolveNext=resolve;});
 await f.controller.playAudiobook(book,chapter(0),"book",q);f.players[0].emit({position:600,finished:true,playing:false});await waitFor(()=>!!resolveNext);
 await f.controller.play(podcast,episode,"podcast");resolveNext("file:///late-next.mp3");await flush();await flush();
 assert.equal(f.controller.getSnapshot().episode.id,episode.id);assert.equal(f.players.at(-1).uri,"podcast");assert.equal(f.players.length,2);
 await f.controller.release();
});
test("pause, replay and replacement while chapter completion is saved cancel auto-next",async()=>{
 for(const action of ["pause","replay","replace"]){const f=fixture();await f.controller.playAudiobook(book,chapter(0),"book",bookQueue());await flush();
 const write=f.storage.writeJson;let finish,blocked=false;
 f.storage.writeJson=async(key,value)=>{if(key===bookProgressKey&&value[chapter(0).id]?.positionSeconds===600&&!blocked){blocked=true;await new Promise(resolve=>{finish=resolve;});}await write(key,value);};
 f.players[0].emit({position:600,finished:true,playing:false});await waitFor(()=>!!finish);
 let pending;if(action==="pause")pending=f.controller.pause();if(action==="replay")await f.controller.resume();if(action==="replace")pending=f.controller.play(podcast,episode,"new");
 finish();if(pending)await pending;await flush();await flush();
 assert.equal(f.players.length,action==="replace"?2:1);
 assert.equal(f.controller.getSnapshot().episode.id,action==="replace"?episode.id:chapter(0).id);
 if(action==="replay")assert.equal(f.controller.getSnapshot().positionSeconds,0);
 await f.controller.release();}
});
test("seeking to an audiobook endpoint does not auto-advance and completed chapter selection replays",async()=>{
 const f=fixture({[bookProgressKey]:{[chapter(0).id]:{positionSeconds:600,durationSeconds:600}}});
 await f.controller.playAudiobook(book,chapter(0),"book",bookQueue());assert.equal(f.controller.getSnapshot().positionSeconds,0);
 await f.controller.seekTo(600);f.players[0].emit({position:600,finished:true,playing:false});await flush();await flush();
 assert.equal(f.players.length,1);await f.controller.release();
});
test("book pin requests are rejected and deleted queued local files fall back to their remote source",async()=>{
 const f=fixture();await f.controller.playPin(book,chapter(0),"book",{...pin,episodeId:chapter(0).id});assert.equal(f.players.length,0);
 await f.controller.playAudiobook(book,chapter(0),"book",bookQueue());
 await f.controller.releaseDownloadedSources([chapter(1).id]);await f.controller.nextChapter();
 assert.equal(f.players.at(-1).uri,chapter(1).audioUrl);assert.equal(f.data.PIN_PLAYBACK,undefined);await f.controller.release();
});

const downloadItem=id=>{const uri="file:///"+id+".mp3";return{podcast,episode:{...episode,id,title:id,audioUrl:"https://audio/"+id},uri,resolveUri:async()=>uri};};
async function finishCurrent(f){f.players.at(-1).emit({position:600,finished:true,playing:false});await flush();await flush();}
test("continuous downloaded podcasts follow the current custom order, stop at its end, and never autoplay a new transfer",async()=>{
 let items=["b","c","a"].map(downloadItem);
 const f=fixture({},undefined,{list:async()=>items});
 await f.controller.play(podcast,items[0].episode,items[0].uri);
 await finishCurrent(f);assert.equal(f.controller.getSnapshot().episode.id,"c");
 await finishCurrent(f);assert.equal(f.controller.getSnapshot().episode.id,"a");
 await finishCurrent(f);assert.equal(f.players.length,3);assert.equal(f.controller.getSnapshot().playing,false);
 items=[...items,downloadItem("newly-downloaded")];await flush();assert.equal(f.players.length,3);
 await f.controller.release();
});
test("automatic next re-reads changed saved order and skips fully-listened podcasts without losing partial resume",async()=>{
 let items=["a","b","c","d"].map(downloadItem);
 const f=fixture({"podstacker.playback.v1":{b:{positionSeconds:600,durationSeconds:600,updatedAt:1},d:{positionSeconds:123,durationSeconds:600,updatedAt:2}}},undefined,{list:async()=>items});
 await f.controller.play(podcast,items[0].episode,items[0].uri);
 items=["a","b","d","c"].map(downloadItem);
 await finishCurrent(f);
 assert.equal(f.controller.getSnapshot().episode.id,"d");assert.equal(f.controller.getSnapshot().positionSeconds,123);
 await finishCurrent(f);assert.equal(f.controller.getSnapshot().episode.id,"c");
 await finishCurrent(f);assert.equal(f.players.length,3);
 await f.controller.play(podcast,downloadItem("b").episode,downloadItem("b").uri);
 assert.equal(f.controller.getSnapshot().positionSeconds,0);
 await f.controller.release();
});
test("auto-delete captures the successor before removing the completed anchor and disposes audio before deletion",async()=>{
 let items=["a","b","c"].map(downloadItem),f;const removed=[];
 f=fixture({}, {shouldDelete:async()=>true,deleteDownload:async id=>{assert.equal(f.players.at(-1).disposed,true);removed.push(id);items=items.filter(item=>item.episode.id!==id);}}, {list:async()=>items});
 await f.controller.play(podcast,items[1].episode,items[1].uri);await finishCurrent(f);
 assert.deepEqual(removed,["b"]);assert.equal(f.controller.getSnapshot().episode.id,"c");
 assert.equal(f.players.length,2);await f.controller.release();
});
test("pause or replacement during auto-delete cannot start a queued successor",async()=>{
 for(const mode of ["pause","replace"]){
  let releaseDeletion;const items=["a","b"].map(downloadItem);
  const f=fixture({}, {shouldDelete:async()=>true,deleteDownload:()=>new Promise(resolve=>{releaseDeletion=resolve;})},{list:async()=>items});
  await f.controller.play(podcast,items[0].episode,items[0].uri);await finishCurrent(f);assert.ok(releaseDeletion);
  // Intent takes effect immediately; persistence waits for the in-flight deletion.
  const intent=mode==="pause"?f.controller.pause():f.controller.play(podcast,{...episode,id:"manual"},"manual-stream");
  assert.equal(f.controller.getSnapshot().playing,false);
  releaseDeletion();await intent;await flush();await flush();
  assert.equal(f.players.length,mode==="pause"?1:2);
  if(mode==="pause")assert.equal(f.controller.getSnapshot().playing,false);else assert.equal(f.controller.getSnapshot().episode.id,"manual");
  await f.controller.release();
 }
});
test("pause, replay, seek or replacement while queue order resolves cancels stale automatic transitions",async()=>{
 for(const mode of ["pause","replay","seek","replace"]){
  let resolveQueue;const items=["a","b"].map(downloadItem);
  const f=fixture({},undefined,{list:()=>new Promise(resolve=>{resolveQueue=resolve;})});
  await f.controller.play(podcast,items[0].episode,items[0].uri);await finishCurrent(f);assert.ok(resolveQueue);
  if(mode==="pause")await f.controller.pause();
  else if(mode==="replay")await f.controller.resume();
  else if(mode==="seek")await f.controller.seekTo(40);
  else await f.controller.play(podcast,{...episode,id:"manual"},"manual-stream");
  resolveQueue(items);await flush();await flush();
  assert.equal(f.players.length,mode==="replace"?2:1);
  if(mode==="replay")assert.equal(f.controller.getSnapshot().positionSeconds,0);
  if(mode==="seek")assert.equal(f.controller.getSnapshot().positionSeconds,40);
  await f.controller.release();
 }
});
test("seeking to an episode endpoint does not auto-advance, while a later natural finish can",async()=>{
 const items=["a","b"].map(downloadItem),f=fixture({},undefined,{list:async()=>items});
 await f.controller.play(podcast,items[0].episode,items[0].uri);await f.controller.seekTo(600);await finishCurrent(f);
 assert.equal(f.players.length,1);
 await f.controller.seekTo(590);f.players[0].emit({position:595,playing:true,finished:false});await finishCurrent(f);
 assert.equal(f.controller.getSnapshot().episode.id,"b");await f.controller.release();
});
test("remote commands have exactly one current-session listener and pause/resume share controller user intent",async()=>{
 const items=["a","b"].map(downloadItem),f=fixture({},undefined,{list:async()=>items});
 await f.controller.play(podcast,items[0].episode,items[0].uri);const first=f.players[0];
 assert.equal(first.commandSubscriptions,1);first.command("pause");await flush();assert.equal(f.controller.getSnapshot().playing,false);
 first.command("play");await flush();assert.equal(f.controller.getSnapshot().playing,true);
 first.command("next");await flush();await flush();assert.equal(f.controller.getSnapshot().episode.id,"b");
 assert.equal(first.commandUnsubscribes,1);first.savedCommandListener("previous");await flush();assert.equal(f.controller.getSnapshot().episode.id,"b");
 await f.controller.release();assert.equal(f.players[1].commandUnsubscribes,1);
});
test("remote adjacent podcast navigation uses display order and manual replay, preserving a paused state",async()=>{
 const items=["a","b","c"].map(downloadItem),f=fixture({"podstacker.playback.v1":{b:{positionSeconds:600,durationSeconds:600,updatedAt:1}}},undefined,{list:async()=>items});
 await f.controller.play(podcast,items[0].episode,items[0].uri);await f.controller.pause();await f.controller.nextMedia();
 assert.equal(f.controller.getSnapshot().episode.id,"b");assert.equal(f.controller.getSnapshot().positionSeconds,0);assert.equal(f.controller.getSnapshot().playing,false);
 await f.controller.resume();f.players.at(-1).emit({position:10});const count=f.players.length;
 await f.controller.previousMedia();assert.equal(f.players.length,count);assert.equal(f.controller.getSnapshot().positionSeconds,0);
 await f.controller.previousMedia();assert.equal(f.controller.getSnapshot().episode.id,"a");await f.controller.release();
});
test("remote previous/next keep pin boundaries and audiobook queues separate from downloaded podcasts",async()=>{
 const items=["a","b"].map(downloadItem),f=fixture({},undefined,{list:async()=>items});
 const second={...pin,id:"pin-remote-2",positionSeconds:50,endSeconds:60};
 f.controller.setPinQueue([pin,second].map(item=>({podcast,episode,uri:"file:///pin",pin:item})));
 await f.controller.playPin(podcast,episode,"file:///pin",pin);await f.controller.nextMedia();
 assert.equal(f.controller.getSnapshot().pin.id,second.id);assert.equal(f.controller.getSnapshot().durationSeconds,10);
 await f.controller.previousMedia();assert.equal(f.controller.getSnapshot().pin.id,pin.id);
 const chapters=[0,1].map(index=>({podcast:book,episode:chapter(index),uri:"book"+index}));
 await f.controller.playAudiobook(book,chapter(0),"book0",chapters);await f.controller.nextMedia();
 assert.equal(f.controller.getSnapshot().episode.id,chapter(1).id);assert.equal(f.controller.getSnapshot().pin,null);
 await f.controller.previousMedia();assert.equal(f.controller.getSnapshot().episode.id,chapter(0).id);
 await f.controller.release();
});
test("automatic next honors reordering across the current anchor while auto-delete choice resolves",async()=>{
 for(const mode of ["inside","last"]){
  let items=(mode==="inside"?["x","a","b"]:["x","a"]).map(downloadItem),resolveDecision;
  const f=fixture({}, {shouldDelete:()=>new Promise(resolve=>{resolveDecision=resolve;}),deleteDownload:async()=>{throw Error("Deletion must remain disabled");}}, {list:async()=>items});
  const selected=downloadItem("a");
  await f.controller.play(podcast,selected.episode,selected.uri);await finishCurrent(f);
  assert.ok(resolveDecision);
  items=(mode==="inside"?["a","x","b"]:["a","x"]).map(downloadItem);
  resolveDecision(false);await flush();await flush();
  assert.equal(f.controller.getSnapshot().episode.id,"x");
  assert.equal(f.players.length,2);
  await f.controller.release();
 }
});

test("deleting a queued podcast during the final progress read cannot load its stale URI",async()=>{
 for(const shouldDelete of [false,true]){
  let items=["a","b","c"].map(id=>{const item=downloadItem(id);delete item.resolveUri;return item;}),listCalls=0,releaseRead;
  const f=fixture({}, {shouldDelete:async()=>shouldDelete,deleteDownload:async id=>{items=items.filter(item=>item.episode.id!==id);}}, {list:async()=>{listCalls++;return items.slice();}});
  await f.controller.play(podcast,items[0].episode,items[0].uri);
  const originalRead=f.storage.readJson.bind(f.storage);let hold=true;
  f.storage.readJson=(key,fallback)=>{
   if(hold&&listCalls>=2&&key==="podstacker.playback.v1"){
    hold=false;return new Promise(resolve=>{releaseRead=()=>resolve(clone(f.data[key]??fallback));});
   }
   return originalRead(key,fallback);
  };
  await finishCurrent(f);assert.ok(releaseRead);
  items=items.filter(item=>item.episode.id!=="b");
  await f.controller.releaseDownloadedSources(["b"]);releaseRead();
  for(let i=0;i<8;i++)await flush();
  assert.ok(!f.players.some(player=>player.uri==="file:///b.mp3"));
  assert.ok(!f.controller.getSnapshot().episode||f.controller.getSnapshot().episode.id==="c");
  await f.controller.release();
 }
});
test("deleting or replacing a podcast while its deferred URI resolves cancels stale source creation",async()=>{
 for(const action of ["delete","replace"]){
  let releaseUri;
  const items=["a","b"].map(downloadItem);
  items[1].resolveUri=()=>new Promise(resolve=>{releaseUri=resolve;});
  const f=fixture({},undefined,{list:async()=>items});
  await f.controller.play(podcast,items[0].episode,items[0].uri);await finishCurrent(f);assert.ok(releaseUri);
  if(action==="delete")await f.controller.releaseDownloadedSources(["b"]);
  else await f.controller.play(podcast,{...episode,id:"manual"},"manual-stream");
  releaseUri("file:///b.mp3");for(let i=0;i<4;i++)await flush();
  assert.ok(!f.players.some(player=>player.uri==="file:///b.mp3"));
  if(action==="replace")assert.equal(f.controller.getSnapshot().episode.id,"manual");
  await f.controller.release();
 }
});

test("failed native status reads preserve last delivered pin and episode progress while releasing the player", async () => {
  for (const isPin of [false, true]) {
    const f = fixture();
    if (isPin) await f.controller.playPin(podcast, episode, "file:///existing.mp3", pin);
    else await f.controller.play(podcast, episode, "file:///existing.mp3");
    const player = f.players[0];
    const position = isPin ? 4 : 123;
    player.emit({ position });
    const failure = new Error("Native status unavailable");
    player.status = () => { throw failure; };
    const dispose = player.dispose.bind(player);
    let disposals = 0;
    player.dispose = () => { disposals++; dispose(); };

    await assert.rejects(f.controller.release(), error => error === failure);
    assert.equal(player.disposed, true);
    assert.equal(player.commandUnsubscribes, 1);
    assert.equal(disposals, 1);
    assert.equal(f.controller.getSnapshot().episode, null);
    assert.equal(f.controller.getSnapshot().playing, false);
    if (isPin) {
      assert.equal(f.data.PIN_PLAYBACK.pin, position);
      assert.equal(f.data["podstacker.playback.v1"], undefined);
    } else {
      assert.equal(f.data["podstacker.playback.v1"].e.positionSeconds, position);
      assert.equal(f.data.PIN_PLAYBACK, undefined);
    }
    player.savedListener({ loaded: true, playing: true, position: 200, duration: 600, finished: false });
    assert.equal(f.controller.getSnapshot().episode, null);
    await f.controller.release();
    assert.equal(disposals, 1);
  }
});

test("a failing unsubscribe cannot prevent command cleanup, native disposal, or released UI state", async () => {
  const f = fixture();
  const calls = [];
  const firstFailure = new Error("Subscription removal failed");
  const secondFailure = new Error("Native disposal failed");
  const create = f.factory.create.bind(f.factory);
  f.factory.create = (...args) => {
    const player = create(...args);
    const subscribe = player.subscribe.bind(player);
    player.subscribe = listener => {
      const unsubscribe = subscribe(listener);
      return () => { calls.push("status"); unsubscribe(); throw firstFailure; };
    };
    const unsubscribeCommands = player.subscribeCommands.bind(player);
    player.subscribeCommands = listener => {
      const unsubscribe = unsubscribeCommands(listener);
      return () => { calls.push("commands"); unsubscribe(); };
    };
    const dispose = player.dispose.bind(player);
    player.dispose = () => { calls.push("dispose"); dispose(); throw secondFailure; };
    return player;
  };
  await f.controller.play(podcast, episode, "file:///existing.mp3");
  f.players[0].emit({ position: 81 });

  await assert.rejects(f.controller.release(), error => error === firstFailure);
  assert.deepEqual(calls, ["status", "commands", "dispose"]);
  assert.equal(f.players[0].disposed, true);
  assert.equal(f.data["podstacker.playback.v1"].e.positionSeconds, 81);
  assert.equal(f.controller.getSnapshot().episode, null);
  assert.equal(f.controller.getSnapshot().playing, false);
});

test("switching sources after native status failure releases the old session and leaves a safe retry", async () => {
  const f = fixture();
  await f.controller.play(podcast, episode, "file:///existing.mp3");
  f.players[0].emit({ position: 48 });
  const failure = new Error("Native status unavailable");
  f.players[0].status = () => { throw failure; };
  const nextEpisode = { ...episode, id: "next" };

  await assert.rejects(f.controller.play(podcast, nextEpisode, "next-stream"), error => error === failure);
  assert.equal(f.players[0].disposed, true);
  assert.equal(f.players.length, 1);
  assert.equal(f.controller.getSnapshot().episode, null);
  await f.controller.play(podcast, nextEpisode, "next-stream");
  assert.equal(f.controller.getSnapshot().episode.id, "next");
  assert.equal(f.data["podstacker.playback.v1"].e.positionSeconds, 48);
  await f.controller.release();
});

test("initial playback errors remain visible when subsequent cleanup also fails", async t => {
  const warnings = [];
  t.mock.method(console, "warn", (...args) => warnings.push(args));
  const f = fixture();
  const loadFailure = new Error("Original audio load failure");
  const cleanupFailure = new Error("Native cleanup failure");
  const create = f.factory.create.bind(f.factory);
  f.factory.create = (...args) => {
    const player = create(...args);
    player.load = () => { throw loadFailure; };
    const dispose = player.dispose.bind(player);
    player.dispose = () => { dispose(); throw cleanupFailure; };
    return player;
  };

  await assert.rejects(f.controller.play(podcast, episode, "file:///existing.mp3"), error => error === loadFailure);
  assert.equal(f.players[0].disposed, true);
  assert.equal(f.players[0].commandUnsubscribes, 1);
  assert.equal(f.controller.getSnapshot().episode, null);
  assert.ok(warnings.some(args => args.includes(cleanupFailure)));
  await f.controller.release();
});

test("provider disposal handles native cleanup rejection after releasing session state", async t => {
  const warnings = [];
  t.mock.method(console, "warn", (...args) => warnings.push(args));
  const f = fixture();
  await f.controller.play(podcast, episode, "file:///existing.mp3");
  f.players[0].emit({ position: 64 });
  const failure = new Error("Native disposal failure");
  const dispose = f.players[0].dispose.bind(f.players[0]);
  f.players[0].dispose = () => { dispose(); throw failure; };

  f.controller.dispose();
  await flush();
  assert.equal(f.players[0].disposed, true);
  assert.equal(f.controller.getSnapshot().episode, null);
  assert.equal(f.data["podstacker.playback.v1"].e.positionSeconds, 64);
  assert.ok(warnings.some(args => args.includes(failure)));
});

test("pending manual hardware navigation cannot race a natural completion into a second transition",async()=>{
 let resolveQueue;const items=["a","b","c"].map(downloadItem),f=fixture({},undefined,{list:()=>new Promise(resolve=>{resolveQueue=resolve;})});
 await f.controller.play(podcast,items[0].episode,items[0].uri);
 const next=f.controller.nextMedia();await flush();
 f.players[0].emit({position:600,finished:true,playing:false});await flush();
 resolveQueue(items);await next;await flush();assert.equal(f.players.length,2);assert.equal(f.controller.getSnapshot().episode.id,"b");
 await f.controller.release();
});

test("independent Pin uses its own file and zero-based clip while preserving original timestamps and episode resume", async () => {
  const original = { ...pin, positionSeconds: 4925, endSeconds: 5202,
    independentAudio: { uri: "file:///doc/podstacker-pin-clips/one.m4a", durationSeconds: 277.01, sizeBytes: 12345, createdAt: 2 } };
  const before = clone(original);
  const f = fixture({ PIN_PLAYBACK: { pin: 67 }, "podstacker.playback.v1": { e: { positionSeconds: 200, durationSeconds: 15000 } } });
  await f.controller.playPin(podcast, episode, original.independentAudio.uri, original);
  const active = f.players[0];
  assert.equal(active.uri, original.independentAudio.uri);
  assert.equal(active.clip.start, 0); assert.equal(active.clip.end, 277);
  assert.equal(f.controller.getSnapshot().positionSeconds, 67);
  assert.equal(f.controller.getSnapshot().durationSeconds, 277);
  assert.deepEqual(f.controller.getSnapshot().pin, before); assert.deepEqual(original, before);
  active.emit({ position: 100 }); await flush();
  assert.equal(f.data.PIN_PLAYBACK.pin, 100);
  assert.equal(f.data["podstacker.playback.v1"].e.positionSeconds, 200);
  assert.ok(f.writes.every(([key]) => key === "PIN_PLAYBACK"));
  await f.controller.release();
});

test("independent clip seeking, minimized 30-second skip, rewind and remote controls remain bounded", async () => {
  const independent = { ...pin, independentAudio: { uri: "file:///clip.m4a", durationSeconds: 9.98, sizeBytes: 900, createdAt: 1 } };
  const f = fixture();
  await f.controller.playPin(podcast, episode, independent.independentAudio.uri, independent);
  assert.equal(f.controller.getSnapshot().durationSeconds, 9.98);
  await f.controller.seekTo(4); await f.controller.skipBackward(15);
  assert.equal(f.controller.getSnapshot().positionSeconds, 0);
  await f.controller.skipForward(30);
  assert.equal(f.controller.getSnapshot().positionSeconds, 9.98);
  assert.equal(f.controller.getSnapshot().playing, false);
  f.players[0].command("play"); await flush();
  assert.equal(f.controller.getSnapshot().positionSeconds, 0);
  assert.equal(f.controller.getSnapshot().pin.id, pin.id);
  assert.equal(f.players.length, 1);
  await f.controller.release();
});

test("mixed reference and independent Pin queues retain source-specific boundaries and next behavior", async () => {
  const independent = { ...pin, id: "independent", positionSeconds: 80, endSeconds: 92,
    independentAudio: { uri: "file:///independent.m4a", durationSeconds: 12, sizeBytes: 999, createdAt: 1 } };
  const f = fixture();
  f.controller.setPinQueue([pin, independent].map(item => ({ podcast, episode, uri: item.independentAudio?.uri ?? "file:///episode.mp3", pin: item })));
  await f.controller.playPin(podcast, episode, "file:///episode.mp3", pin);
  assert.equal(f.players[0].clip.start, 30);
  await f.controller.nextPin();
  assert.equal(f.players[1].uri, independent.independentAudio.uri);
  assert.equal(f.players[1].clip.start, 0); assert.equal(f.players[1].clip.end, 12);
  assert.equal(f.controller.getSnapshot().pin.positionSeconds, 80);
  await f.controller.previousMedia();
  assert.equal(f.controller.getSnapshot().pin.id, pin.id);
  assert.equal(f.players[2].clip.start, 30);
  await f.controller.release();
});

test("invalid independent audio fails explicitly rather than opening the original episode", async () => {
  for (const metadata of [{uri:"https://remote/clip",durationSeconds:10},{uri:"file:///clip",durationSeconds:0},{uri:"file:///clip",durationSeconds:NaN}]) {
    const f = fixture();
    await assert.rejects(f.controller.playPin(podcast,episode,metadata.uri,{...pin,independentAudio:metadata}),/independent audio is unavailable/);
    assert.equal(f.players.length,0);
    await f.controller.release();
  }
});

test("deleting an original episode leaves its playing independent Pin intact but releases reference Pins", async () => {
  for (const independent of [false,true]) {
    const f=fixture(),selected=independent?{...pin,independentAudio:{uri:"file:///clip.m4a",durationSeconds:10,sizeBytes:100,createdAt:1}}:pin;
    await f.controller.playPin(podcast,episode,independent?selected.independentAudio.uri:"file:///episode.mp3",selected);
    const active=f.players[0];await f.controller.releaseDownloadedSources([episode.id]);
    assert.equal(active.disposed,!independent);
    assert.equal(f.controller.getSnapshot().playing,independent);
    if(independent)assert.equal(f.controller.getSnapshot().pin.id,pin.id);
    await f.controller.release();
  }
});

test("a missing independent file may use a resolved original source with its original bounds", async () => {
  const f=fixture(),selected={...pin,independentAudio:{uri:"file:///missing-clip.m4a",durationSeconds:10,sizeBytes:100,createdAt:1}};
  await f.controller.playPin(podcast,episode,"file:///available-original.mp3",selected);
  assert.equal(f.players[0].uri,"file:///available-original.mp3");
  assert.equal(f.players[0].clip.start,30);assert.equal(f.players[0].clip.end,40);
  await f.controller.releaseDownloadedSources([episode.id]);
  assert.equal(f.players[0].disposed,true);await f.controller.release();
});
test("original deletion removes stale reference queue entries without interrupting a playing independent Pin", async () => {
  const f=fixture(),independent={...pin,id:"own",independentAudio:{uri:"file:///clip.m4a",durationSeconds:10,sizeBytes:100,createdAt:1}};
  f.controller.setPinQueue([{podcast,episode,uri:independent.independentAudio.uri,pin:independent},{podcast,episode,uri:"file:///episode.mp3",pin}]);
  await f.controller.playPin(podcast,episode,independent.independentAudio.uri,independent);
  await f.controller.releaseDownloadedSources([episode.id]);await f.controller.nextPin();
  assert.equal(f.players.length,1);assert.equal(f.controller.getSnapshot().pin.id,"own");
  await f.controller.release();
});

test("Pin queue re-resolves converted audio and keeps original identity, bounds and progress", async () => {
  const f=fixture({PIN_PLAYBACK:{converted:3}}),second={...pin,id:"converted",positionSeconds:80,endSeconds:92};
  let latest=second,calls=0;
  const queued={podcast,episode,uri:"file:///deleted-episode.mp3",pin:second,resolveSource:async()=>{calls++;return{pin:latest,uri:latest.independentAudio?.uri??"file:///episode.mp3"};}};
  f.controller.setPinQueue([{podcast,episode,uri:"file:///episode.mp3",pin},queued]);
  await f.controller.playPin(podcast,episode,"file:///episode.mp3",pin);
  latest={...second,independentAudio:{uri:"file:///new-clip.m4a",durationSeconds:12,sizeBytes:200,createdAt:2}};
  await f.controller.nextPin();assert.equal(calls,1);assert.equal(f.players.length,2);assert.equal(f.players[1].uri,"file:///new-clip.m4a");assert.equal(f.players[1].clip.start,0);assert.equal(f.players[1].clip.end,12);
  assert.equal(f.controller.getSnapshot().positionSeconds,3);assert.equal(f.controller.getSnapshot().pin.id,"converted");assert.equal(f.controller.getSnapshot().pin.positionSeconds,80);assert.equal(f.data["podstacker.playback.v1"],undefined);
  await f.controller.release();
});
test("manual Pin navigation cannot override Pause, replay, replacement, or a newer navigation while source resolves", async () => {
  for(const action of ["pause","replay","replace","newer"]){
    const f=fixture(),second={...pin,id:"second"};const resolves=[];
    const queued={podcast,episode,uri:"old",pin:second,resolveSource:()=>new Promise(resolve=>resolves.push(resolve))};
    f.controller.setPinQueue([{podcast,episode,uri:"file:///episode",pin},queued]);await f.controller.playPin(podcast,episode,"file:///episode",pin);
    const pending=f.controller.nextPin();await flush();assert.equal(resolves.length,1);
    let newer;if(action==="pause")await f.controller.pause();else if(action==="replay")await f.controller.resume();else if(action==="replace")await f.controller.play(podcast,{...episode,id:"new-episode"},"https://new");else{newer=f.controller.nextPin();await flush();resolves[1]({pin:second,uri:"file:///latest"});await newer;}
    resolves[0]({pin:second,uri:"file:///stale"});await pending;await flush();
    assert.ok(!f.players.some(player=>player.uri==="file:///stale"));assert.equal(f.players.length,["replace","newer"].includes(action)?2:1);
    if(action==="pause")assert.equal(f.controller.getSnapshot().playing,false);
    await f.controller.release();
  }
});
test("automatic Pin next resolution cannot escape the stopped endpoint after Pause or replacement", async () => {
  for(const action of ["pause","replace"]){
    const f=fixture(),second={...pin,id:"second"};let finish;
    f.controller.setPinQueue([{podcast,episode,uri:"file:///episode",pin},{podcast,episode,uri:"old",pin:second,resolveSource:()=>new Promise(resolve=>{finish=resolve;})}]);
    await f.controller.playPin(podcast,episode,"file:///episode",pin);f.players[0].emit({position:10,finished:true,playing:false});await flush();await flush();assert.ok(finish);
    if(action==="pause")await f.controller.pause();else await f.controller.play(podcast,{...episode,id:"new"},"https://new");
    finish({pin:second,uri:"file:///stale"});await flush();await flush();assert.ok(!f.players.some(player=>player.uri==="file:///stale"));
    if(action==="pause"){assert.equal(f.controller.getSnapshot().pin.id,pin.id);assert.equal(f.controller.getSnapshot().playing,false);assert.equal(f.controller.getSnapshot().positionSeconds,10);}
    await f.controller.release();
  }
});
test("a natural Pin endpoint during manual next waits for only that navigation and preserves one replacement",async()=>{
  const f=fixture(),second={...pin,id:"second"};let finish,calls=0;
  f.controller.setPinQueue([{podcast,episode,uri:"file:///episode",pin},{podcast,episode,uri:"old",pin:second,resolveSource:()=>{calls++;return new Promise(resolve=>{finish=resolve;});}}]);
  await f.controller.playPin(podcast,episode,"file:///episode",pin);const pending=f.controller.nextPin();await flush();
  f.players[0].emit({position:10,finished:true,playing:false});await flush();await flush();assert.equal(calls,1);
  finish({pin:second,uri:"file:///next"});await pending;await flush();assert.equal(f.players.length,2);assert.equal(f.controller.getSnapshot().pin.id,"second");assert.equal(calls,1);
  await f.controller.release();
});
test("failed Pin source recovery leaves the current bounded clip stopped without opening full episode audio",async t=>{
  t.mock.method(console,"warn",()=>{});const f=fixture(),second={...pin,id:"missing"};
  f.controller.setPinQueue([{podcast,episode,uri:"file:///episode",pin},{podcast,episode,uri:"file:///deleted",pin:second,resolveSource:async()=>{throw Error("Pin audio is missing");}}]);
  await f.controller.playPin(podcast,episode,"file:///episode",pin);f.players[0].emit({position:10,finished:true,playing:false});await flush();await flush();
  assert.equal(f.players.length,1);assert.equal(f.controller.getSnapshot().pin.id,pin.id);assert.equal(f.controller.getSnapshot().playing,false);assert.equal(f.controller.getSnapshot().positionSeconds,10);assert.equal(f.players[0].disposed,false);
  await assert.rejects(f.controller.nextPin(),/missing/);assert.equal(f.players.length,1);await f.controller.release();
});
test("queue resolver cannot substitute a different saved Pin identity",async()=>{
  const f=fixture(),second={...pin,id:"second"};
  f.controller.setPinQueue([{podcast,episode,uri:"file:///episode",pin},{podcast,episode,uri:"old",pin:second,resolveSource:async()=>({pin:{...second,episodeId:"other"},uri:"file:///other"})}]);
  await f.controller.playPin(podcast,episode,"file:///episode",pin);await assert.rejects(f.controller.nextPin(),/no longer available/);assert.equal(f.players.length,1);assert.equal(f.controller.getSnapshot().pin.id,pin.id);await f.controller.release();
});
test("deleting an original keeps resolver-based independent queue entries available for refreshed next",async()=>{
  const f=fixture(),first={...pin,independentAudio:{uri:"file:///first.m4a",durationSeconds:10,sizeBytes:100,createdAt:1}},second={...pin,id:"second",independentAudio:{uri:"file:///second.m4a",durationSeconds:10,sizeBytes:100,createdAt:1}};
  f.controller.setPinQueue([{podcast,episode,uri:first.independentAudio.uri,pin:first},{podcast,episode,uri:"file:///old-episode",pin:{...pin,id:"second"},resolveSource:async()=>({pin:second,uri:second.independentAudio.uri})}]);
  await f.controller.playPin(podcast,episode,first.independentAudio.uri,first);await f.controller.releaseDownloadedSources([episode.id]);await f.controller.nextPin();
  assert.equal(f.players.length,2);assert.equal(f.players[1].uri,second.independentAudio.uri);assert.equal(f.players[1].clip.start,0);assert.equal(f.controller.getSnapshot().pin.id,"second");await f.controller.release();
});

test("deleting a queued Pin source while its resolver waits cancels the stale load without interrupting another independent clip",async()=>{
  const f=fixture(),first={...pin,independentAudio:{uri:"file:///first.m4a",durationSeconds:10,sizeBytes:100,createdAt:1}},otherEpisode={...episode,id:"other-episode"},second={...pin,id:"second",episodeId:"other-episode"};let finish;
  f.controller.setPinQueue([{podcast,episode,uri:first.independentAudio.uri,pin:first},{podcast,episode:otherEpisode,uri:"old",pin:second,resolveSource:()=>new Promise(resolve=>{finish=resolve;})}]);
  await f.controller.playPin(podcast,episode,first.independentAudio.uri,first);const pending=f.controller.nextPin();await flush();assert.ok(finish);
  await f.controller.releaseDownloadedSources([otherEpisode.id]);finish({pin:second,uri:"file:///deleted.mp3"});await pending;await flush();
  assert.equal(f.players.length,1);assert.equal(f.players[0].disposed,false);assert.equal(f.controller.getSnapshot().pin.id,pin.id);assert.equal(f.controller.getSnapshot().playing,true);
  await f.controller.release();
});
