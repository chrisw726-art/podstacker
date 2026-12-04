const {test}=require("node:test"),assert=require("node:assert/strict"),load=require("./load-typescript.cjs");
function fixture(options={}){
 const records=options.records||Object.fromEntries(["a","b","c"].map((id,index)=>[id,{episodeId:id,podcastId:id==="b"?"p2":"p1",episodeTitle:id,audioUrl:"https://audio/"+id,status:"done",downloadedAt:index+1,progress:1}]));
 let preferences=options.preferences||{sort:"manual",grouping:"off",order:["c","a","b"]};const reads=[],checked=[];
 const library={p1:{id:"p1",title:"Show One",publisher:"Alpha",feedUrl:"one",source:"apple",addedAt:1},p2:{id:"p2",title:"Show Two",publisher:"Beta",feedUrl:"two",source:"apple",addedAt:2}};
 const api=load("src/lib/downloadPlaybackQueue.ts",{
  "expo-file-system/legacy":{getInfoAsync:async uri=>{checked.push(uri);if(options.info)return options.info(uri,records);return{exists:true};}},
  "../state/downloads":{getAllDownloads:()=>records,isEpisodeDownloaded:id=>records[id]?.status==="done",getPlaybackUri:id=>"file:///"+id+".mp3"},
  "../state/listPreferences":{getListPreferences:async()=>preferences},
  "./storage":{KEYS:{LIBRARY:"library",EPISODES:"episodes"},readJson:async(key,f)=>{reads.push(key);return key==="library"?library:key==="episodes"?{p1:[{id:"a",podcastId:"p1",pubDate:"2026-01-29",durationSeconds:5040}]}:f;}},
  "./listOrder":load("src/lib/listOrder.ts"),"./downloadPresentation":load("src/lib/downloadPresentation.ts"),
 });
 return{api,records,reads,checked,setPreferences:value=>{preferences=value;}};
}
test("podcast completion queue uses current custom order and real cached episode/show metadata",async()=>{
 const f=fixture();let queue=await f.api.getPodcastDownloadQueue();assert.deepEqual(queue.map(item=>item.episode.id),["c","a","b"]);
 assert.equal(queue[1].episode.durationSeconds,5040);assert.equal(queue[1].episode.pubDate,"2026-01-29");assert.equal(queue[1].podcast.title,"Show One");
 f.setPreferences({sort:"manual",grouping:"off",order:["b","c","a"]});queue=await f.api.getPodcastDownloadQueue();assert.deepEqual(queue.map(item=>item.episode.id),["b","c","a"]);
 assert.ok(f.reads.every(key=>key==="library"||key==="episodes"));assert.deepEqual(Object.keys(f.records),["a","b","c"]);
});
test("grouped queue order matches downloaded display rows, not map insertion order",async()=>{
 const f=fixture({preferences:{sort:"oldest",grouping:"publisher",order:[]}}),queue=await f.api.getPodcastDownloadQueue();
 assert.deepEqual(queue.map(item=>item.episode.id),["a","c","b"]);assert.ok(queue.every(item=>item.uri.startsWith("file:")));
});

test("queued local URI resolution rejects a deleted record and never returns a remote fallback",async()=>{
 const f=fixture(),queue=await f.api.getPodcastDownloadQueue(),selected=queue.find(item=>item.episode.id==="b");
 assert.equal(await selected.resolveUri(),"file:///b.mp3");
 delete f.records.b;
 await assert.rejects(selected.resolveUri(),/no longer available/);
});
test("queued local URI resolution rechecks record identity after a delayed file lookup",async()=>{
 let hold=false,releaseInfo;
 const f=fixture({info:async uri=>hold&&uri.includes("/b.")?new Promise(resolve=>{releaseInfo=resolve;}):{exists:true}});
 const selected=(await f.api.getPodcastDownloadQueue()).find(item=>item.episode.id==="b");
 hold=true;const pending=selected.resolveUri();await new Promise(setImmediate);assert.ok(releaseInfo);
 f.records.b={...f.records.b};releaseInfo({exists:true});
 await assert.rejects(pending,/no longer available/);
});

test("incomplete, missing, and concurrently deleted local files are skipped without starting transfers",async()=>{
 const f=fixture({info:async(uri,records)=>{if(uri.includes("/a."))delete records.a;return{exists:!uri.includes("/b.")};}});
 f.records.c.status="downloading";
 assert.deepEqual(await f.api.getPodcastDownloadQueue(),[]);
 assert.equal(f.records.c.status,"downloading");assert.ok(f.checked.every(uri=>uri.startsWith("file:")));
});
