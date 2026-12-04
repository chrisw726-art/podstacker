const {test}=require("node:test"),assert=require("node:assert/strict"),React=require("react"),{create,act}=require("react-test-renderer"),load=require("./load-typescript.cjs");
global.IS_REACT_ACT_ENVIRONMENT=true;
const flush=()=>new Promise(setImmediate);
async function fixture(status,errorMessage,{foreground=true}={}) {
 const calls=[],records=status?{ep:{episodeId:"ep",podcastId:"p",status,progress:0,errorMessage}}:{};
 const ep={id:"ep",podcastId:"p",title:"Episode",audioUrl:"http://dts.podtrac.com/audio.mp3"};
 const visibilityListeners=new Set(),downloadListeners=new Set();
 const metrics={downloadReads:0,commits:0};
 const visibility={getSnapshot:()=>foreground,subscribe(fn){visibilityListeners.add(fn);return()=>visibilityListeners.delete(fn);}};
 const polling=load("src/lib/foregroundPolling.ts",{"./appVisibility":{appVisibility:visibility}});
 const Screen=load("app/podcast/[podcastId]/index.tsx",{
  "react-native":{PanResponder:{create:()=>({panHandlers:{}})},View:"View",Text:"Text",Image:"Image",Pressable:"Pressable",Alert:{alert:()=>calls.push("alert")},FlatList:p=>React.createElement("List",null,p.data.map(item=>React.createElement("Row",{key:item.id},p.renderItem({item}))))},
  "expo-router":{useLocalSearchParams:()=>({podcastId:"p"}),useRouter:()=>({back(){},push(){}})},
  "../../../src/lib/podcastGestures":load("src/lib/podcastGestures.ts"),
  "../../../src/lib/foregroundPolling":polling,
  "../../../src/theme/ThemeProvider":{useTheme:()=>({})},
  "../../../src/lib/storage":{KEYS:{LIBRARY:"library"},writeJson:async()=>{}},
  "../../../src/lib/rss":{fetchEpisodesFromFeed:async()=>[]},
  "../../../src/state/podcastPreview":{getPodcastPreview:()=>undefined},
  "../../../src/state/library":{getLibrary:async()=>({p:{id:"p",title:"Show",artworkUrl:"art"}}),getEpisodesForPodcast:async()=>[ep],refreshLibraryFeeds:async()=>{},removeFromLibrary:async()=>{}},
  "../../../src/state/downloads":{getAllDownloads:()=>{metrics.downloadReads++;return records;},subscribeDownloads:fn=>{downloadListeners.add(fn);return()=>downloadListeners.delete(fn);},getPlaybackUri:()=>"",enqueueDownload:async()=>calls.push("enqueue"),pauseDownload:async()=>calls.push("pause"),resumeDownload:async()=>calls.push("resume"),retryDownload:async()=>calls.push("retry")},
  "../../../src/state/player":{usePlayer:()=>({play:()=>calls.push("play")})},
  "../../../src/components/Metal":{MetalSurface:p=>React.createElement("Surface",p,p.children),MetalButton:p=>React.createElement("Pressable",p,React.createElement("Text",null,p.label)),MetalPlayButton:p=>React.createElement("Pressable",p)},
 }).default;
 let renderer;await act(async()=>{renderer=create(React.createElement(React.Profiler,{id:"podcast",onRender:()=>metrics.commits++},React.createElement(Screen)));await flush();});
 const button=()=>renderer.root.findAllByType("Pressable").find(n=>n.props.testID==="episode-download-ep");
 return {renderer,calls,button,metrics,downloadListeners,visibilityListeners,
  async visible(value){await act(async()=>{foreground=value;for(const fn of [...visibilityListeners])fn();await flush();});},
  async updateDownload(patch){await act(async()=>{records.ep={...records.ep,...patch};for(const fn of [...downloadListeners])fn();await flush();});},
  async close(){await act(async()=>renderer.unmount());}};
}
test("podcast detail shows failed download explanation and Retry for both old and new records",async()=>{
 for(const message of [undefined,"Audio server returned HTTP 503. Try again later."]) {
  const f=await fixture("error",message);
  try {
   assert.match(f.button().props.accessibilityLabel,/Retry download/);
   const text=f.renderer.root.findAllByType("Text").map(n=>n.children.join("")).join(" ");
   assert.ok(text.includes(message||"Download failed. Tap Retry"));assert.ok(text.includes("Retry"));
   await act(async()=>{f.button().props.onPress({stopPropagation(){}});await flush();});
   assert.deepEqual(f.calls,["retry"]);
  }finally{await f.close();}
 }
});
test("podcast download controls preserve new download, pause and resume without starting playback",async()=>{
 for(const [status,action] of [[undefined,"enqueue"],["downloading","pause"],["paused","resume"]]) {
  const f=await fixture(status);
  try {await act(async()=>{f.button().props.onPress({stopPropagation(){}});await flush();});assert.deepEqual(f.calls,[action]);}
  finally{await f.close();}
 }
 for(const status of ["done","queued"]){const f=await fixture(status);try{assert.equal(f.button().props.disabled,true);assert.notEqual(f.button().children.length,0);}finally{await f.close();}}
});

test("podcast download progress detaches background UI and resumes once with current records",async()=>{
 const f=await fixture("downloading");
 try {
  assert.equal(f.downloadListeners.size,1);
  await f.visible(false);
  assert.equal(f.downloadListeners.size,0);
  const before={...f.metrics};
  for(let progress=1;progress<=25;progress++)await f.updateDownload({progress:progress/25});
  await f.updateDownload({status:"paused"});
  assert.deepEqual(f.metrics,before,"hidden progress neither clones download records nor commits React UI");
  await f.visible(true);
  assert.equal(f.downloadListeners.size,1);
  assert.equal(f.metrics.downloadReads,before.downloadReads+1);
  assert.equal(f.metrics.commits,before.commits+1,"foreground applies one current snapshot");
  assert.match(f.button().props.accessibilityLabel,/Resume download/);
  await act(async()=>{f.button().props.onPress({stopPropagation(){}});await flush();});
  assert.deepEqual(f.calls,["resume"]);
 }finally{await f.close();}
 assert.equal(f.downloadListeners.size,0);
 assert.equal(f.visibilityListeners.size,0);
});

test("podcast mounted in background waits for foreground before reading download progress",async()=>{
 const f=await fixture("downloading",undefined,{foreground:false});
 try {
  assert.equal(f.metrics.downloadReads,0);
  assert.equal(f.downloadListeners.size,0);
  const before=f.metrics.commits;
  await f.updateDownload({status:"error",errorMessage:"Latest background failure"});
  assert.equal(f.metrics.commits,before);
  await f.visible(true);
  assert.equal(f.metrics.downloadReads,1);
  assert.match(f.button().props.accessibilityLabel,/Retry download/);
  assert.ok(f.renderer.root.findAllByType("Text").some(node=>node.children.join("").includes("Latest background failure")));
 }finally{await f.close();}
});

