const {test}=require('node:test'),assert=require('node:assert/strict'),React=require('react'),{create,act}=require('react-test-renderer'),load=require('./load-typescript.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;
const {PlaybackController}=load('src/state/playbackController.ts'),visibleStore=load('src/lib/visibleStore.ts');
const flush=()=>new Promise(setImmediate),clone=x=>JSON.parse(JSON.stringify(x));
const podcast={id:'pod',title:'Podcast',feedUrl:'feed',source:'apple',addedAt:1};
const episode={id:'episode',podcastId:'pod',title:'Episode',audioUrl:'https://audio.example/episode'};
const pin={id:'pin',podcastId:'pod',episodeId:'episode',positionSeconds:30,endSeconds:40,title:'Clip',createdAt:1};
function fixture(){
 const listeners=new Set(),players=[],writes=[],roots=new Set(),seen={},renders={};let active=true,queue=[];
 const data={},settings={autoDeleteListenedDownloads:false,continuousPlay:true};
 const visibility={getSnapshot:()=>active,subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);}};
 const factory={configurations:0,async configure(){this.configurations++;},create(uri,clip){
  const statusListeners=new Set(),commands=new Set();
  const port={uri,clip,plays:0,pauses:0,disposals:0,reuses:0,statusListeners,commands,
   value:{loaded:true,playing:false,position:0,duration:clip?clip.end-clip.start:600,finished:false},
   status(){return{...this.value};},emit(patch){Object.assign(this.value,patch);statusListeners.forEach(fn=>fn(this.status()));},
   load(){this.emit({});},subscribe(fn){statusListeners.add(fn);return()=>statusListeners.delete(fn);},
   subscribeCommands(fn){commands.add(fn);return()=>commands.delete(fn);},command(value){commands.forEach(fn=>fn(value));},
   play(){this.plays++;this.emit({playing:true,finished:false});},pause(){this.pauses++;this.emit({playing:false});},
   async seek(position){this.emit({position,finished:false});},controls(){},
   prepareHandoff(){this.pause();},reuseSource(next){this.uri=next;this.reuses++;this.value={loaded:true,playing:false,position:0,duration:600,finished:false};},
   dispose(){this.disposals++;statusListeners.clear();commands.clear();this.value.playing=false;},
  };players.push(port);return port;
 }};
 const runtime=load('src/state/playerRuntime.ts',{
  '../lib/audioEngine':{audioFactory:factory},'../lib/appVisibility':{appVisibility:visibility},'../lib/visibleStore':visibleStore,
  '../lib/storage':{readJson:async(key,fallback)=>clone(data[key]??fallback),writeJson:async(key,value)=>{data[key]=clone(value);writes.push([key,clone(value)]);}},
  '../lib/downloadPlaybackQueue':{getPodcastDownloadQueue:async()=>queue},'./downloads':{isEpisodeDownloaded:()=>true,deleteDownload:async()=>{}},
  '../lib/episodeDeletion':{shouldAutoDeleteEpisode:async()=>settings.autoDeleteListenedDownloads},
  './settings':{getSettings:async()=>settings},'./playbackController':{PlaybackController},
 });
 const api=load('src/state/player.tsx',{'./playerRuntime':runtime});
 async function mount(name='main',strict=false){function Consumer(){const value=api.usePlayer();seen[name]=value;renders[name]=(renders[name]||0)+1;return React.createElement('PlayerSnapshot',{position:value.positionSeconds,playing:value.playing,episode:value.episode?.id});}let element=React.createElement(api.PlayerProvider,null,React.createElement(Consumer));if(strict)element=React.createElement(React.StrictMode,null,element);let root;await act(async()=>{root=create(element);await flush();});roots.add(root);return root;}
 async function unmount(root){await act(async()=>root.unmount());roots.delete(root);}
 return{runtime,players,writes,data,factory,seen,renders,listeners,mount,unmount,setQueue(value){queue=value;},
  async visibility(value){active=value;await act(async()=>{listeners.forEach(fn=>fn());await flush();});},
  async emit(port,patch){await act(async()=>{port.emit(patch);await flush();});},
  async command(port,value){await act(async()=>{port.command(value);await flush();});},
  async close(){for(const root of [...roots])await unmount(root);await runtime.getPlayerRuntime().controller.release();await flush();},
 };
}
async function play(f){await act(async()=>{await f.seen.main.play(podcast,episode,'file:///episode.mp3');await flush();});return f.players.at(-1);}
test('runtime is lazy and UI recreation reuses the current controller/player without pausing or releasing it',async()=>{
 const f=fixture();try{
  assert.equal(f.players.length,0);const firstRoot=await f.mount();const runtime=f.runtime.getPlayerRuntime(),port=await play(f);
  await f.emit(port,{position:120});const plays=port.plays,pauses=port.pauses;
  await f.unmount(firstRoot);assert.equal(port.disposals,0);assert.equal(port.statusListeners.size,1);assert.equal(port.value.playing,true);assert.equal(f.listeners.size,0);
  await f.emit(port,{position:125});assert.equal(f.data['podstacker.playback.v1'].episode.positionSeconds,125);
  await f.mount('rebuilt');assert.equal(f.runtime.getPlayerRuntime(),runtime);assert.equal(f.players.length,1);assert.equal(f.seen.rebuilt.positionSeconds,125);
  assert.equal(port.plays,plays);assert.equal(port.pauses,pauses);assert.equal(port.disposals,0);assert.equal(port.commands.size,1);
 }finally{await f.close();}
});
test('hundreds of hidden status events keep processing and saving progress without rendering consumers',async()=>{
 const f=fixture();try{await f.mount();const port=await play(f);await f.visibility(false);const renders=f.renders.main,visible=f.seen.main;
  await act(async()=>{for(let position=1;position<=200;position++)port.emit({position});await flush();await flush();});
  assert.equal(f.renders.main,renders);assert.equal(f.seen.main,visible);assert.equal(f.runtime.getPlayerRuntime().controller.getSnapshot().positionSeconds,200);
  assert.equal(f.data['podstacker.playback.v1'].episode.positionSeconds,200);assert.equal(port.value.playing,true);assert.equal(port.statusListeners.size,1);
  await f.visibility(true);assert.equal(f.renders.main,renders+1);assert.equal(f.seen.main.positionSeconds,200);assert.equal(f.players.length,1);
 }finally{await f.close();}
});
test('overlapping and StrictMode UI roots share one live player and cannot dispose each other',async()=>{
 const f=fixture();try{const a=await f.mount('main',true),port=await play(f),b=await f.mount('other',true);
  assert.equal(f.listeners.size,1);assert.equal(f.players.length,1);await f.unmount(a);assert.equal(port.disposals,0);assert.equal(port.value.playing,true);
  await f.emit(port,{position:40});assert.equal(f.seen.other.positionSeconds,40);await f.unmount(b);assert.equal(port.disposals,0);assert.equal(f.listeners.size,0);
 }finally{await f.close();}
});
test('returning to the UI does not resume over an external audio interruption',async()=>{
 const f=fixture();try{await f.mount();const port=await play(f),plays=port.plays;await f.visibility(false);
  await f.emit(port,{playing:false,position:31});await f.visibility(true);assert.equal(f.seen.main.playing,false);assert.equal(port.plays,plays);
  await f.visibility(false);await f.emit(port,{playing:true,position:32});await f.visibility(true);assert.equal(f.seen.main.playing,true);assert.equal(f.seen.main.positionSeconds,32);assert.equal(port.plays,plays);
 }finally{await f.close();}
});
test('manual pause from notification while hidden survives foreground and UI recreation',async()=>{
 const f=fixture();try{const root=await f.mount(),port=await play(f);await f.emit(port,{position:45});await f.visibility(false);await f.command(port,'pause');
  const plays=port.plays;assert.equal(port.value.playing,false);await f.unmount(root);await f.visibility(true);await f.mount('restored');
  assert.equal(f.seen.restored.playing,false);assert.equal(f.seen.restored.positionSeconds,45);assert.equal(port.plays,plays);assert.equal(port.disposals,0);
 }finally{await f.close();}
});
test('bounded Pin completion still stops and preserves separate episode progress while UI is hidden',async()=>{
 const f=fixture();try{await f.mount();await act(async()=>f.seen.main.playPin(podcast,episode,'file:///episode.mp3',pin));const port=f.players.at(-1);
  await f.visibility(false);const renders=f.renders.main;await f.emit(port,{position:10,finished:true,playing:false});await flush();
  assert.equal(f.runtime.getPlayerRuntime().controller.getSnapshot().playing,false);assert.equal(f.runtime.getPlayerRuntime().controller.getSnapshot().pin.id,'pin');
  assert.equal(f.data['podstacker.playback.v1'],undefined);assert.equal(f.data.PIN_PLAYBACK.pin,undefined);assert.equal(f.renders.main,renders);
  await f.visibility(true);assert.equal(f.seen.main.positionSeconds,10);assert.equal(f.seen.main.playing,false);assert.equal(f.players.length,1);
 }finally{await f.close();}
});
test('continuous playback crosses podcast boundaries while hidden and resumes UI with only the latest item',async()=>{
 const f=fixture();try{await f.mount();const otherPodcast={...podcast,id:'other'},nextEpisode={...episode,id:'next',podcastId:'other'};
  f.setQueue([{podcast,episode,uri:'file:///episode.mp3'},{podcast:otherPodcast,episode:nextEpisode,uri:'file:///next.mp3'}]);const port=await play(f);
  await f.visibility(false);const renders=f.renders.main;await f.emit(port,{position:600,finished:true,playing:false});await flush();await flush();
  assert.equal(f.runtime.getPlayerRuntime().controller.getSnapshot().episode.id,'next');assert.equal(port.value.playing,true);assert.equal(f.renders.main,renders);
  assert.equal(f.players.length,1);assert.equal(port.reuses,1);await f.visibility(true);assert.equal(f.seen.main.episode.id,'next');assert.equal(f.seen.main.podcast.id,'other');
 }finally{await f.close();}
});
test('explicit release still disposes audio and a later play creates only one replacement',async()=>{
 const f=fixture();try{await f.mount();const first=await play(f);await act(async()=>f.seen.main.release());assert.equal(first.disposals,1);assert.equal(f.seen.main.episode,null);
  await play(f);assert.equal(f.players.length,2);assert.equal(f.players[1].disposals,0);assert.equal(f.players[1].value.playing,true);
 }finally{await f.close();}
});
