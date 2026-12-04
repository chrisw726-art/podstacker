const {test}=require("node:test"),assert=require("node:assert/strict"),load=require("./load-typescript.cjs");
const clone=value=>JSON.parse(JSON.stringify(value)),flush=()=>new Promise(setImmediate);
const pin=id=>({id,podcastId:"p",episodeId:"episode",title:"Moment "+id,note:"Note",positionSeconds:30,endSeconds:40,createdAt:1,extraLegacyField:{keep:true}});
function fixture(initial={}) {
 const data={pins:clone(initial),PIN_PLAYBACK:{old:4},stacks:{untouched:["old"]}},writes=[],deleted=[];let fail=false,hold;
 const read=async(key,f)=>clone(Object.hasOwn(data,key)?data[key]:f);
 const storage={KEYS:{PINS:"pins"},readJson:read,readJsonStrict:read,writeJson:async(key,value)=>{if(hold){const wait=hold;hold=null;await wait;}if(fail)throw Error("Disk full");data[key]=clone(value);writes.push(key);}};
 const api=load("src/state/pinStore.ts",{"../lib/storage":storage,"expo-file-system/legacy":{documentDirectory:"file:///doc/",deleteAsync:async uri=>deleted.push(uri)}});
 return{api,data,writes,deleted,storage,fail(value){fail=value;},hold(value){hold=value;}};
}
test("serialized capture, conversion and edits preserve IDs, ordering, notes, metadata and unrelated data",async()=>{
 const old=pin("old"),f=fixture({p:[old]});let notifications=0;f.api.subscribePins(()=>notifications++);
 await Promise.all([f.api.addPin("p",pin("new")),f.api.updatePin("p","old",{independentAudio:{uri:"file:///doc/podstacker-pin-clips/old.m4a",durationSeconds:10,sizeBytes:100,createdAt:2}}),f.api.updatePin("p","new",{note:"Edited"})]);
 assert.deepEqual((await f.api.getPins("p")).map(p=>p.id),["new","old"]);
 assert.equal(f.data.pins.p[0].note,"Edited");assert.equal(f.data.pins.p[1].positionSeconds,30);assert.deepEqual(f.data.pins.p[1].extraLegacyField,{keep:true});
 assert.equal(f.data.pins.p[1].title,old.title);assert.equal(f.data.PIN_PLAYBACK.old,4);assert.deepEqual(f.data.stacks,{untouched:["old"]});assert.equal(notifications,3);
});
test("reads wait for prior writes and observers are notified only after a durable commit",async()=>{
 const f=fixture();let finish,notices=0,readDone=false;f.hold(new Promise(resolve=>{finish=resolve;}));f.api.subscribePins(()=>notices++);
 const adding=f.api.addPin("p",pin("one"));const reading=f.api.getAllPins().then(value=>{readDone=true;return value;});await flush();
 assert.equal(readDone,false);assert.equal(notices,0);finish();await adding;assert.equal((await reading).p[0].id,"one");assert.equal(notices,1);
});
test("failed durable writes reject, preserve data and do not poison subsequent mutations",async()=>{
 const f=fixture({p:[pin("keep")]});let notices=0;f.api.subscribePins(()=>notices++);f.fail(true);
 await assert.rejects(f.api.updatePin("p","keep",{note:"Lost"}),/Disk full/);assert.equal(f.data.pins.p[0].note,"Note");assert.equal(notices,0);
 f.fail(false);await f.api.updatePin("p","keep",{note:"Retry"});assert.equal(f.data.pins.p[0].note,"Retry");assert.equal(notices,1);
});
test("adding Pins never evicts older captures and duplicate saves retain their position",async()=>{
 const initial=Array.from({length:201},(_,index)=>pin("old"+index)),f=fixture({p:initial});
 await f.api.addPin("p",pin("new"));assert.equal(f.data.pins.p.length,202);assert.equal(f.data.pins.p.at(-1).id,"old200");
 await f.api.addPin("p",{...initial[10],note:"Updated"});assert.equal(f.data.pins.p.length,202);assert.equal(f.data.pins.p[11].id,"old10");
});
test("removing reference Pins never deletes episode audio or progress",async()=>{
 const f=fixture({p:[pin("old")]});await f.api.removePin("p","old");assert.deepEqual(f.data.pins,{});assert.deepEqual(f.deleted,[]);assert.equal(f.data.PIN_PLAYBACK.old,4);
});
test("independent Pin removal only cleans an owned clip after its last reference is durably removed",async()=>{
 const uri="file:///doc/podstacker-pin-clips/shared.m4a",independentAudio={uri,durationSeconds:10,sizeBytes:100,createdAt:1};
 const f=fixture({p:[{...pin("one"),independentAudio},{...pin("two"),independentAudio}]});
 await f.api.removePin("p","one");assert.deepEqual(f.deleted,[]);await f.api.removePin("p","two");assert.deepEqual(f.deleted,[uri]);
});
test("a failed Pin delete preserves its clip file and original record",async()=>{
 const f=fixture({p:[{...pin("old"),independentAudio:{uri:"file:///doc/podstacker-pin-clips/one.m4a"}}]});f.fail(true);
 await assert.rejects(f.api.removePin("p","old"),/Disk full/);assert.equal(f.data.pins.p[0].id,"old");assert.deepEqual(f.deleted,[]);
});
test("foreign, episode and traversing URIs are never deleted by Pin cleanup",async()=>{
 for(const uri of ["file:///doc/podstacker/episode.mp3","file:///doc/podstacker-pin-clips/../episode.mp3","file:///doc/podstacker-pin-clips/%2e%2e%2fepisode.mp3","https://server/clip.m4a"]){
 const f=fixture({p:[{...pin("old"),independentAudio:{uri}}]});await f.api.removePin("p","old");assert.deepEqual(f.deleted,[]);}
});
test("updating missing Pins rejects without resurrecting them or adding duplicates",async()=>{
 const f=fixture({p:[pin("one")]});await assert.rejects(f.api.updatePin("p","gone",{note:"Recover"}),/no longer saved/);assert.deepEqual(f.writes,[]);assert.equal(f.data.pins.p.length,1);
});
test("unsubscribing preserves all captured moments, clips and saved playback",async()=>{
 const f=fixture({p:[pin("keep")]});f.data.library={p:{id:"p",title:"Podcast",feedUrl:"feed",source:"apple",addedAt:1}};f.data.episodes={p:[{id:"episode"}]};let retained;
 f.storage.KEYS.LIBRARY="library";f.storage.KEYS.EPISODES="episodes";
 const library=load("src/state/library.ts",{"../lib/storage":f.storage,"./pinStore":f.api,"../lib/rss":{},"./downloads":{retainDownloadMetadata:async map=>{retained=clone(map);}}});
 await library.removeFromLibrary("p");assert.deepEqual(f.data.library,{});assert.deepEqual(f.data.episodes,{});assert.equal(f.data.pins.p[0].id,"keep");assert.equal(f.data.PIN_PLAYBACK.old,4);assert.deepEqual(f.deleted,[]);assert.equal(retained.p.title,"Podcast");
});

test("malformed Pin storage rejects all writes without replacing existing records", async () => {
  for (const value of [[], null, {p:"bad"}, {p:[null]}, {p:[{id:4}]}]) {
    const f=fixture();f.data.pins=value;
    await assert.rejects(f.api.addPin("p",pin("new")),/could not be read safely/);
    assert.deepEqual(f.data.pins,value);assert.deepEqual(f.writes,[]);assert.deepEqual(f.deleted,[]);
  }
});
test("strict JSON reads distinguish absent records from corruption and never modify storage", async () => {
  let raw=null,reads=0;
  const storage=load("src/lib/storage.ts",{"@react-native-async-storage/async-storage":{default:{getItem:async()=>{reads++;return raw;}}}});
  assert.deepEqual(await storage.readJsonStrict("pins",{}),{});
  raw="{broken";await assert.rejects(storage.readJsonStrict("pins",{}),/Nothing was reset/);
  raw="";await assert.rejects(storage.readJsonStrict("pins",{}),/Nothing was reset/);
  raw='{"p":[{"id":"old"}]}';assert.equal((await storage.readJsonStrict("pins",{})).p[0].id,"old");assert.equal(reads,4);
});
