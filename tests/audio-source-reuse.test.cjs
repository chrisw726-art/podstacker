const{test}=require('node:test'),assert=require('node:assert/strict'),load=require('./load-typescript.cjs');
const clone=value=>JSON.parse(JSON.stringify(value)),flush=()=>new Promise(setImmediate);
async function settle(){for(let n=0;n<20;n++)await flush();}
function fixture(platform='android'){
 const calls=[],listeners=new Map();let background=false;
 const raw={id:'native-one',podStackerMediaCommandsVersion:1,podStackerClipBoundsVersion:1,createCount:0,
  currentStatus:{isLoaded:true,playing:false,currentTime:0,duration:600,didJustFinish:false},
  setPodStackerRemoteReady(ready){calls.push(['ready',ready]);this.remoteReady=ready;},
  pause(){calls.push(['pause']);this.currentStatus.playing=false;},
  play(){calls.push(['play']);this.currentStatus.playing=true;this.currentStatus.didJustFinish=false;},
  replace(source){calls.push(['replace',source.uri]);this.source=source;this.currentStatus={isLoaded:true,playing:false,currentTime:0,duration:600,didJustFinish:false};this.emit({});},
  emit(patch){Object.assign(this.currentStatus,patch);listeners.get('playbackStatusUpdate')?.({...this.currentStatus});},
  async seekTo(seconds){calls.push(['seek',seconds]);this.currentStatus.currentTime=seconds;this.currentStatus.didJustFinish=false;},
  setActiveForLockScreen(active,metadata){calls.push(['activate',metadata.title]);if(background)throw Error('ForegroundServiceStartNotAllowedException');this.active=active;},
  updateLockScreenMetadata(metadata){calls.push(['metadata',metadata.title]);this.metadata=metadata;},
  clearLockScreenControls(){calls.push(['clear-controls']);this.active=false;},
  remove(){calls.push(['remove']);},release(){calls.push(['release']);},
  addListener(event,listener){listeners.set(event,listener);let live=true;return{remove(){if(live&&listeners.get(event)===listener)listeners.delete(event);live=false;}};},
 };
 const{audioFactory}=load('src/lib/audioEngine.ts',{'expo-audio':{createAudioPlayer(source,options){raw.createCount++;assert.equal(options.downloadFirst,false);return raw;},setAudioModeAsync:async()=>{}},'react-native':{Platform:{OS:platform}}});
 return{raw,calls,listeners,factory:audioFactory,background(value){background=value;}};
}
const show={id:'one',title:'First show',feedUrl:'feed',source:'apple',addedAt:1};
const item=(id,podcastId='one')=>({podcast:{...show,id:podcastId,title:'Show '+podcastId},episode:{id,podcastId,title:id,audioUrl:'https://audio/'+id},uri:'file:///'+id+'.mp3'});

test('Android source reuse keeps one native player and active media session and resets intent before replacement',async()=>{
 const f=fixture(),port=f.factory.create('file:///first',null);port.load();port.controls(show,{title:'First'},null);await port.seek(50);port.play();f.background(true);
 const initial=f.calls.length;port.reuseSource('file:///second');assert.equal(port.status().loaded,false);assert.equal(f.raw.remoteReady,false);
 port.controls({...show,title:'Another show'},{title:'Second'},null);port.load();await port.seek(23);port.play();
 assert.equal(f.raw.createCount,1);assert.equal(f.calls.filter(c=>c[0]==='activate').length,1);assert.deepEqual(f.calls.filter(c=>c[0]==='metadata'),[['metadata','Second']]);
 assert.ok(!f.calls.slice(initial).some(c=>['release','remove','clear-controls'].includes(c[0])));
 assert.ok(f.calls.slice(initial).findIndex(c=>c[0]==='pause')<f.calls.slice(initial).findIndex(c=>c[0]==='replace'));assert.equal(f.raw.source.uri,'file:///second');assert.equal(f.raw.currentStatus.currentTime,23);assert.equal(f.raw.remoteReady,true);port.dispose();
});

test('queued old status payloads cannot finish or load a replacement source on the same Android native ID',async()=>{
 const f=fixture(),port=f.factory.create('file:///first',null),oldEvents=[],newEvents=[];
 const off=port.subscribe(status=>oldEvents.push(status));port.load();const oldCallback=f.listeners.get('playbackStatusUpdate');off();port.reuseSource('file:///second');
 port.subscribe(status=>newEvents.push(status));const newCallback=f.listeners.get('playbackStatusUpdate');
 oldCallback({isLoaded:true,currentTime:600,duration:600,didJustFinish:true});newCallback({isLoaded:true,currentTime:600,duration:600,didJustFinish:true});assert.deepEqual(newEvents,[]);
 port.load();f.raw.currentStatus={isLoaded:false,playing:false,currentTime:0,duration:0,didJustFinish:false};
 newCallback({isLoaded:true,playing:false,currentTime:600,duration:600,didJustFinish:true});assert.equal(newEvents.at(-1).loaded,false);assert.equal(newEvents.at(-1).finished,false);assert.equal(newEvents.at(-1).position,0);
 const count=oldEvents.length;oldCallback({isLoaded:true,currentTime:600,didJustFinish:true});assert.equal(oldEvents.length,count);port.dispose();
});

test('an old saved seek cannot enable remote playback after the native player changes source',async()=>{
 const f=fixture(),port=f.factory.create('first',null);port.load();let finishOld,finishNew;
 f.raw.seekTo=()=>new Promise(resolve=>{finishOld=resolve;});const old=port.seek(100);
 port.reuseSource('second');port.load();finishOld();await old;assert.equal(f.raw.remoteReady,false);
 f.raw.seekTo=()=>new Promise(resolve=>{finishNew=resolve;});const next=port.seek(45);assert.equal(f.raw.remoteReady,false);finishNew();await next;assert.equal(f.raw.remoteReady,true);port.dispose();
});

test('old command callbacks are fenced when a reusable player receives a new episode',()=>{
 const f=fixture(),port=f.factory.create('first',null),old=[],next=[];port.subscribeCommands(command=>old.push(command));const callback=f.listeners.get('podStackerMediaCommand');
 port.reuseSource('second');port.subscribeCommands(command=>next.push(command));callback({playerId:f.raw.id,command:'next'});assert.deepEqual(old,[]);assert.deepEqual(next,[]);
 f.listeners.get('podStackerMediaCommand')({playerId:f.raw.id,command:'pause'});assert.deepEqual(next,['pause']);port.dispose();
});

test('pin and non-Android ports cannot reuse a full-episode source or inherit its bounds',()=>{
 for(const platform of ['android','ios','web']){
  const f=fixture(platform),pin={id:'pin',title:'Clip'},clip={start:30,end:40,pin};
  const port=f.factory.create('first',clip);assert.equal(port.reuseSource,undefined);port.load();if(platform==='android')assert.equal(f.raw.source.clipEndSeconds,40);port.dispose();
  if(platform!=='android'){const full=f.factory.create('full',null);assert.equal(full.reuseSource,undefined);full.dispose();}
 }
});

test('source reuse rejects a released owner and disposal still clears and releases it exactly once',()=>{
 const f=fixture(),port=f.factory.create('first',null);port.load();port.controls(show,{title:'First'},null);port.reuseSource('second');port.load();port.dispose();port.dispose();
 for(const name of ['clear-controls','remove','release'])assert.equal(f.calls.filter(c=>c[0]===name).length,1);
 assert.throws(()=>port.reuseSource('third'),/released|unavailable/);assert.equal(port.status().loaded,false);
});

test('real Android adapter and controller continue across shows in background without re-promoting the service',async()=>{
 const{PlaybackController}=load('src/state/playbackController.ts'),f=fixture(),a=item('first'),b=item('second','two'),queue=[a,b];
 const data={'podstacker.playback.v1':{second:{positionSeconds:47,durationSeconds:600}}},deleted=[];
 const store={async readJson(key,fallback){return clone(data[key]??fallback);},async writeJson(key,value){data[key]=clone(value);}};
 const controller=new PlaybackController(f.factory,store,{shouldDelete:async()=>true,deleteDownload:async id=>{assert.equal(f.raw.source.uri,b.uri);assert.equal(f.raw.currentStatus.isLoaded,true);assert.ok(!f.calls.some(c=>c[0]==='release'));deleted.push(id);}}, {list:async()=>queue,shouldContinue:async()=>true});
 await controller.play(a.podcast,a.episode,a.uri);f.background(true);f.raw.emit({isLoaded:true,playing:false,currentTime:599.72,duration:600,didJustFinish:true});await settle();
 assert.equal(controller.getSnapshot().episode?.id,'second');assert.equal(controller.getSnapshot().podcast?.id,'two');assert.equal(controller.getSnapshot().positionSeconds,47);assert.equal(controller.getSnapshot().playing,true);
 assert.equal(f.raw.createCount,1);assert.equal(f.calls.filter(c=>c[0]==='activate').length,1);assert.deepEqual(deleted,['first']);assert.equal(data['podstacker.playback.v1'].first.positionSeconds,600);await controller.release();
});


test('real adapter gates direct native Play and preserves Bluetooth Pause intent during next URI lookup',async()=>{
 const{PlaybackController}=load('src/state/playbackController.ts'),f=fixture(),a=item('first'),b=item('second','two');let resolveUri;
 b.resolveUri=()=>new Promise(resolve=>{resolveUri=resolve;});
 const data={},store={async readJson(key,fallback){return clone(data[key]??fallback);},async writeJson(key,value){data[key]=clone(value);}};
 const controller=new PlaybackController(f.factory,store,undefined,{list:async()=>[a,b],shouldContinue:async()=>true});
 await controller.play(a.podcast,a.episode,a.uri);f.background(true);const plays=f.calls.filter(c=>c[0]==='play').length;
 const pending=controller.nextMedia({autoplay:true});await settle();assert.ok(resolveUri);assert.equal(f.raw.remoteReady,false);
 const remotePlay=()=>{f.listeners.get('podStackerMediaCommand')?.({playerId:f.raw.id,command:'play'});if(f.raw.remoteReady)f.raw.play();};
 remotePlay();await settle();assert.equal(f.calls.filter(c=>c[0]==='play').length,plays,'pending Play must not replay the outgoing source');
 assert.ok(f.listeners.get('podStackerMediaCommand'),'pending transport keeps a command listener');
 f.listeners.get('podStackerMediaCommand')({playerId:f.raw.id,command:'pause'});await settle();
 resolveUri(b.uri);await pending;assert.equal(controller.getSnapshot().episode.id,'second');assert.equal(controller.getSnapshot().playing,false);assert.equal(f.calls.filter(c=>c[0]==='play').length,plays);
 await controller.resume();assert.equal(controller.getSnapshot().playing,true);assert.equal(f.raw.source.uri,b.uri);assert.equal(f.raw.createCount,1);await controller.release();
});

test('independent Pin uses existing Android adapter, native zero bounds and one owner through background and Bluetooth commands',async()=>{
 const {PlaybackController}=load('src/state/playbackController.ts'),f=fixture(),a=item('episode');
 const pin={id:'independent-pin',podcastId:a.podcast.id,episodeId:a.episode.id,positionSeconds:180,endSeconds:192,title:'Moment',note:'Keep me',createdAt:1,
  independentAudio:{uri:'file:///doc/podstacker-pin-clips/clip.m4a',durationSeconds:12,sizeBytes:1234,createdAt:2}};
 const data={PIN_PLAYBACK:{'independent-pin':5},'podstacker.playback.v1':{episode:{positionSeconds:300,durationSeconds:600}}};
 const writes=[],store={async readJson(key,fallback){return clone(data[key]??fallback);},async writeJson(key,value){data[key]=clone(value);writes.push(key);}};
 const controller=new PlaybackController(f.factory,store);
 await controller.playPin(a.podcast,a.episode,pin.independentAudio.uri,pin);
 assert.equal(f.raw.createCount,1);assert.equal(f.raw.source.uri,pin.independentAudio.uri);
 assert.equal(f.raw.source.clipStartSeconds,0);assert.equal(f.raw.source.clipEndSeconds,12);
 assert.equal(controller.getSnapshot().positionSeconds,5);assert.equal(controller.getSnapshot().pin.positionSeconds,180);
 f.background(true);await controller.releaseDownloadedSources([a.episode.id]);
 assert.equal(f.raw.createCount,1);assert.ok(!f.calls.some(call=>call[0]==='release'));
 f.listeners.get('podStackerMediaCommand')({playerId:f.raw.id,command:'pause'});await settle();
 assert.equal(controller.getSnapshot().playing,false);
 f.listeners.get('podStackerMediaCommand')({playerId:f.raw.id,command:'play'});await settle();
 assert.equal(controller.getSnapshot().playing,true);
 await controller.skipForward(30);assert.equal(f.raw.currentStatus.currentTime,12);assert.equal(controller.getSnapshot().playing,false);
 assert.equal(controller.getSnapshot().pin.id,pin.id);assert.equal(f.raw.createCount,1);
 assert.equal(f.calls.filter(call=>call[0]==='activate').length,1);assert.equal(data['podstacker.playback.v1'].episode.positionSeconds,300);
 assert.ok(writes.every(key=>key==='PIN_PLAYBACK'));await controller.release();
});
