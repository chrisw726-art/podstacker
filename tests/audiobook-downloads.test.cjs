const {test}=require("node:test"),assert=require("node:assert/strict"),load=require("./load-typescript.cjs");
const clone=value=>JSON.parse(JSON.stringify(value)),flush=()=>new Promise(setImmediate);
const DL="podstacker.audiobooks.downloads.v1",CAT="podstacker.audiobooks.catalog.v1";
const book={id:"42",source:"librivox",title:"Book",authors:["Author"],narrators:["Reader"],url:"https://librivox.org/book",genres:[],chapters:[0,1,2].map(index=>({id:"librivox:book:42:chapter:"+index,bookId:"42",index,title:"Chapter "+index,audioUrl:"https://archive.org/audio/"+index+".mp3",durationSeconds:120}))};
function fixture(initial={},options={}) {
 const data=clone(initial),writes=[],requests=[],files=new Set(options.files||[]),deletions=[];
 const fs={documentDirectory:"file:///app/",makeDirectoryAsync:async()=>{},getInfoAsync:async uri=>({exists:uri.endsWith("/")||files.has(uri)}),deleteAsync:async uri=>{deletions.push(uri);files.delete(uri);},
 createDownloadResumable(url,uri,_opts,progress,resumeData) {
  const request={url,uri,progress,resumeData,method:null};requests.push(request);
  const begin=method=>{request.method=method;files.add(uri);if(options.auto){progress({totalBytesWritten:100,totalBytesExpectedToWrite:100});return Promise.resolve({uri,status:200,headers:{"content-type":"audio/mpeg"}});}return new Promise((resolve,reject)=>{request.resolve=response=>resolve(response??{uri,status:200,headers:{"content-type":"audio/mpeg"}});request.reject=reject;});};
  return {downloadAsync:()=>begin("download"),resumeAsync:()=>begin("resume"),pauseAsync:async()=>{if(options.pause)return options.pause(request);request.resolve?.(undefined);return{resumeData:"10",fileUri:uri,url,options:{}};}};
 }};
 const api=load("src/state/audiobookDownloads.ts",{"../lib/appVisibility":{},"../lib/foregroundPolling":{},"expo-file-system/legacy":fs,"../lib/storage":{readJson:async(key,f)=>clone(data[key]??f),writeJson:async(key,value)=>{writes.push(key);data[key]=clone(value);}},"../lib/downloadTransport":load("src/lib/downloadTransport.ts")});
 return{api,data,writes,requests,files,deletions};
}
async function until(testFn){for(let i=0;i<50&&!testFn();i++)await flush();assert.ok(testFn(),"Expected asynchronous state");}
function stored(chapter,status="done"){return{chapter,bookId:book.id,bookTitle:book.title,authors:book.authors,status,progress:status==="done"?1:0,requestedAt:1};}
test("book downloads use separate keys and files and never change podcast/pin records",async()=>{
 const preserved={"podstacker.downloads.v1":{episode:{status:"done"}},"podstacker.playback.v1":{episode:{positionSeconds:23}},PIN_PLAYBACK:{pin:4},"podstacker.pins.v1":{pod:[{id:"pin",note:"keep"}]}};
 const f=fixture(preserved,{auto:true});await f.api.enqueueAudiobookChapters(book);
 await until(()=>Object.values(f.api.getAudiobookDownloads()).every(r=>r.status==="done"));
 assert.equal(f.requests.length,3);assert.ok([...f.files].every(uri=>uri.startsWith("file:///app/podstacker-audiobooks/")));
 for(const[key,value]of Object.entries(preserved))assert.deepEqual(f.data[key],value);
 assert.ok(f.writes.every(key=>key===DL||key===CAT));
 assert.equal((await f.api.getCachedAudiobook("42")).chapters.length,3);
});
test("a whole-book queue starts at most two transfers and advances without playback actions",async()=>{
 const f=fixture();await f.api.enqueueAudiobookChapters(book);
 assert.equal(f.requests.length,2);assert.equal(f.api.getAudiobookDownloads()[book.chapters[2].id].status,"queued");
 f.requests[0].resolve();await until(()=>f.requests.length===3);
 f.requests[1].resolve();f.requests[2].resolve();await until(()=>Object.values(f.api.getAudiobookDownloads()).every(r=>r.status==="done"));
 assert.equal(f.requests.length,3);
});
test("queued/in-flight restoration pauses instead of silently starting downloads on launch",async()=>{
 const f=fixture({[DL]:{a:stored(book.chapters[0],"queued"),b:stored(book.chapters[1],"downloading")},[CAT]:{"42":book}});
 await f.api.ensureAudiobookDownloads();assert.equal(f.requests.length,0);
 assert.ok(Object.values(f.api.getAudiobookDownloads()).every(r=>r.status==="paused"));
});
test("paused chapter persists native resume data and resumes through the same isolated manager",async()=>{
 const f=fixture();await f.api.enqueueAudiobookChapters(book,[book.chapters[0]]);
 const request=f.requests[0];request.progress({totalBytesWritten:50,totalBytesExpectedToWrite:100});
 await f.api.pauseAudiobookDownload(book.chapters[0].id);
 assert.equal(f.data[DL][book.chapters[0].id].status,"paused");assert.equal(f.data[DL][book.chapters[0].id].resumeData,"10");
 await f.api.enqueueAudiobookChapters(book,[book.chapters[0]]);
 await until(()=>f.requests.length===2);
 assert.equal(f.requests[1].method,"resume");assert.equal(f.requests[1].resumeData,"10");
 f.requests[1].resolve();await until(()=>f.api.getAudiobookDownloads()[book.chapters[0].id].status==="done");
});
test("missing partial file drops stale resume data before creating a native task",async()=>{
 const chapter=book.chapters[0],rec={...stored(chapter,"paused"),resumeData:"100"};
 const f=fixture({[DL]:{[chapter.id]:rec},[CAT]:{"42":book}});
 await f.api.enqueueAudiobookChapters(book,[chapter]);await until(()=>f.requests.length===1);
 assert.equal(f.requests[0].resumeData,undefined);assert.equal(f.requests[0].method,"download");
 f.requests[0].resolve();await until(()=>f.api.getAudiobookDownloads()[chapter.id].status==="done");
});
test("deletion releases selected chapters before deleting audio and late callbacks cannot restore them",async()=>{
 const f=fixture();await f.api.enqueueAudiobookChapters(book);const request=f.requests[0];let release;
 const deletion=f.api.deleteAudiobookAudio("42",undefined,ids=>new Promise(resolve=>{assert.equal(ids.length,3);release=resolve;}));
 await until(()=>!!release);assert.equal(f.deletions.length,0);
 release();await deletion;request.progress({totalBytesWritten:100,totalBytesExpectedToWrite:100});request.resolve();
 await flush();assert.deepEqual(f.api.getAudiobookDownloads(),{});assert.deepEqual(f.data[DL],{});
 assert.equal(f.requests.length,2);assert.equal((await f.api.getCachedAudiobook("42")).title,"Book");
});
test("HTTP error and HTML responses stay failed; retry is explicit and creates a fresh native task",async()=>{
 const f=fixture();const chapter=book.chapters[0];await f.api.enqueueAudiobookChapters(book,[chapter]);
 f.requests[0].resolve({uri:f.requests[0].uri,status:403,headers:{"content-type":"text/html"}});
 await until(()=>f.api.getAudiobookDownloads()[chapter.id].status==="error");
 assert.match(f.api.getAudiobookDownloads()[chapter.id].errorMessage,/HTTP 403/);
 await f.api.enqueueAudiobookChapters(book,[chapter]);assert.equal(f.requests.length,2);
 f.requests[1].resolve();await until(()=>f.api.getAudiobookDownloads()[chapter.id].status==="done");
});
test("missing offline file falls back to the chapter stream and offers a download retry",async()=>{
 const chapter=book.chapters[0],f=fixture({[DL]:{[chapter.id]:stored(chapter)},[CAT]:{"42":book}});
 assert.equal(await f.api.getAudiobookPlaybackUri(chapter),chapter.audioUrl);
 assert.equal(f.api.getAudiobookDownloads()[chapter.id].status,"error");assert.match(f.api.getAudiobookDownloads()[chapter.id].errorMessage,/missing/);
});
test("failed pause after native completion leaves a resumable paused record, never a phantom active transfer",async()=>{
 const chapter=book.chapters[0];
 const f=fixture({}, {pause:async request=>{request.resolve();await flush();throw Error("Native task already finished");}});
 await f.api.enqueueAudiobookChapters(book,[chapter]);
 await assert.rejects(f.api.pauseAudiobookDownload(chapter.id),/already finished/);
 assert.equal(f.api.getAudiobookDownloads()[chapter.id].status,"paused");
 assert.equal(f.data[DL][chapter.id].status,"paused");
 assert.equal(f.api.getAudiobookDownloads()[chapter.id].resumeData,undefined);
 await f.api.enqueueAudiobookChapters(book,[chapter]);
 await until(()=>f.requests.length===2);
 assert.equal(f.requests[1].method,"download");
 f.requests[1].resolve();await until(()=>f.api.getAudiobookDownloads()[chapter.id].status==="done");
});
test("failed pause preserves a still-active native transfer until its real completion",async()=>{
 const chapter=book.chapters[0];
 const f=fixture({}, {pause:async()=>{throw Error("Native pause failed");}});
 await f.api.enqueueAudiobookChapters(book,[chapter]);
 await assert.rejects(f.api.pauseAudiobookDownload(chapter.id),/Native pause failed/);
 assert.equal(f.api.getAudiobookDownloads()[chapter.id].status,"downloading");
 assert.equal(f.requests.length,1);
 f.requests[0].resolve();await until(()=>f.api.getAudiobookDownloads()[chapter.id].status==="done");
});

test("audiobook adapter keeps namespaced chapter identity, dynamic local source resolution and resume",async()=>{
 const calls=[],local="file:///app/chapter.mp3";
 const api=load("src/lib/audiobookPlayback.ts",{"../state/audiobookDownloads":{getAudiobookPlaybackUri:async chapter=>{calls.push(chapter.id);return local;}}});
 const player={episode:null,pin:null,playing:false,pause:async()=>calls.push("pause"),resume:async()=>calls.push("resume"),playAudiobook:async(podcast,episode,uri,queue)=>{assert.equal(podcast.mediaKind,"audiobook");assert.equal(episode.id,book.chapters[1].id);assert.equal(queue.length,3);assert.equal(await queue[2].resolveUri(),local);calls.push("play");}};
 await api.playAudiobookChapter(player,book,book.chapters[1]);assert.deepEqual(calls,[book.chapters[2].id,"play"]);
 const progress={[book.chapters[0].id]:{positionSeconds:120,durationSeconds:120,updatedAt:5},[book.chapters[1].id]:{positionSeconds:31,durationSeconds:120,updatedAt:6},"podcast:episode":{positionSeconds:45,durationSeconds:99,updatedAt:100}};
 assert.equal(api.chooseResumeChapter(book,progress).id,book.chapters[1].id);
 assert.equal(api.chooseResumeChapter(book,progress,new Set([book.chapters[2].id])).id,book.chapters[2].id);
 assert.equal(api.formatBookDuration(5040),"1 hr 24 min");assert.equal(api.formatBookDuration(0),undefined);
});
