const {test}=require("node:test"),assert=require("node:assert/strict"),React=require("react"),{create,act}=require("react-test-renderer"),load=require("./load-typescript.cjs");
global.IS_REACT_ACT_ENVIRONMENT=true;
const clone=x=>JSON.parse(JSON.stringify(x)),flush=()=>new Promise(setImmediate);
async function fixture(options={}) {
 const data={p:[{id:"existing",note:"Keep me"}]},writes=[],conversions=[];let current,fail=options.fail;
 const storage={KEYS:{PINS:"pins"},readJson:async()=>clone(data),readJsonStrict:async()=>clone(data),writeJson:async(key,value)=>{if(fail)throw Error("Disk full");Object.keys(data).forEach(k=>delete data[k]);Object.assign(data,clone(value));writes.push([key,clone(value)]);}};
 const store=load("src/state/pinStore.ts",{"../lib/storage":storage,"expo-file-system/legacy":{documentDirectory:"file:///doc/",deleteAsync:async()=>{}}});
 const api=load("src/state/pins.tsx",{"./pinStore":store,"./settings":{getSettings:async()=>({pinStorageMode:options.mode??"ask"})},"../lib/pinStorage":{convertPinsToIndependent:async ids=>{conversions.push(ids);if(options.convert)return options.convert(ids);if(options.extractionError)throw Error(options.extractionError);}}});
 function Harness(){current=api.usePins();return null;}
 let renderer;await act(async()=>{renderer=create(React.createElement(api.PinsProvider,null,React.createElement(Harness)));await flush();});
 return {data,writes,conversions,store,fail(value){fail=value;},context:()=>current,async close(){await act(async()=>renderer.unmount());}};
}
const podcast={id:"p",title:"Podcast",source:"apple",feedUrl:"feed"};
const episode={id:"e",podcastId:"p",title:"Episode",audioUrl:"url",episodeUrl:"https://publisher.com/episode",pubDate:"2026-01-01"};
test("audiobook capture is blocked at the provider and cancels stale podcast marking without touching saved pins",async()=>{
 const f=await fixture();try{
  await act(async()=>f.context().startCapture(10,episode,podcast));assert.equal(f.context().captureState.status,"marking");
  await act(async()=>f.context().startCapture(12,{...episode,mediaKind:"audiobook",bookId:"11"},{...podcast,mediaKind:"audiobook"}));
  assert.equal(f.context().captureState.status,"idle");assert.equal(f.context().pendingPin,null);
  await act(async()=>f.context().savePendingPin({title:"Book pin",note:"Should not save"}));
  assert.deepEqual(f.context().pins,f.data);assert.deepEqual(f.writes,[]);
 }finally{await f.close();}
});
test("podcast start/end capture and saved episode snapshots still work",async()=>{
 const f=await fixture();try{
  await act(async()=>f.context().startCapture(12,episode,podcast));
  await act(async()=>f.context().endCapture(20));
  await act(async()=>f.context().savePendingPin({title:"Moment",note:"Note"}));
  const saved=f.writes[0][1].p[0];assert.equal(saved.positionSeconds,12);assert.equal(saved.endSeconds,20);assert.equal(saved.pubDate,episode.pubDate);assert.equal(saved.episodeUrl,episode.episodeUrl);assert.equal(saved.source,"apple");assert.equal(saved.note,"Note");
  assert.equal(f.writes[0][1].p[1].id,"existing");assert.equal(f.context().pendingPin,null);
 }finally{await f.close();}
});

test("repeated save presses produce one durable Pin with stable identity",async()=>{
 const f=await fixture();try{
  await act(async()=>f.context().startCapture(12,episode,podcast));await act(async()=>f.context().endCapture(20));
  await act(async()=>{await Promise.all([f.context().savePendingPin({title:"One",note:"Keep"}),f.context().savePendingPin({title:"One",note:"Keep"})]);});
  assert.equal(f.writes.length,1);assert.equal(f.data.p.length,2);assert.equal(f.data.p[0].note,"Keep");assert.deepEqual(f.conversions,[]);
 }finally{await f.close();}
});
test("failed durable capture save keeps the pending moment open and a retry does not duplicate it",async()=>{
 const f=await fixture({fail:true});try{
  await act(async()=>f.context().startCapture(12,episode,podcast));await act(async()=>f.context().endCapture(20));
  await act(async()=>assert.rejects(f.context().savePendingPin({title:"Keep",note:"Notes"}),/Disk full/));
  assert.ok(f.context().pendingPin);assert.equal(f.data.p.length,1);assert.equal(f.writes.length,0);
  f.fail(false);await act(async()=>f.context().savePendingPin({title:"Keep",note:"Notes"}));
  assert.equal(f.data.p.length,2);assert.equal(f.context().pendingPin,null);assert.equal(f.data.p[0].title,"Keep");
 }finally{await f.close();}
});
test("automatic extraction failure keeps the reference Pin and records a retryable error without losing metadata",async()=>{
 const f=await fixture({mode:"independent",extractionError:"Codec unavailable"});try{
  await act(async()=>f.context().startCapture(12,episode,podcast));await act(async()=>f.context().endCapture(20));
  await act(async()=>{await f.context().savePendingPin({title:"Moment",note:"Preserve me"});await flush();await flush();});
  assert.equal(f.data.p.length,2);assert.equal(f.conversions.length,1);assert.equal(f.conversions[0][0],f.data.p[0].id);
  assert.equal(f.data.p[0].extractionError,"Codec unavailable");assert.equal(f.data.p[0].positionSeconds,12);assert.equal(f.data.p[0].endSeconds,20);assert.equal(f.data.p[0].note,"Preserve me");assert.equal(f.data.p[0].independentAudio,undefined);
  assert.equal(f.context().pendingPin,null);
 }finally{await f.close();}
});

test("removing a Pin during automatic extraction does not resurrect it when extraction later fails",async t=>{
 let rejectConversion;t.mock.method(console,"warn",()=>{});
 const f=await fixture({mode:"independent",convert:()=>new Promise((_resolve,reject)=>{rejectConversion=reject;})});try{
  await act(async()=>f.context().startCapture(12,episode,podcast));await act(async()=>f.context().endCapture(20));
  await act(async()=>{await f.context().savePendingPin({title:"Removed",note:"Note"});await flush();});
  assert.ok(rejectConversion);const id=f.data.p[0].id;
  await act(async()=>f.store.removePin("p",id));
  await act(async()=>{rejectConversion(Error("Cancelled"));await flush();await flush();});
  assert.deepEqual(f.data.p.map(pin=>pin.id),["existing"]);assert.deepEqual(f.context().pins.p.map(pin=>pin.id),["existing"]);
 }finally{await f.close();}
});
