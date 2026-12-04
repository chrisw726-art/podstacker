const {test}=require('node:test'),assert=require('node:assert/strict'),React=require('react'),{create,act}=require('react-test-renderer'),load=require('./load-typescript.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;
const flush=()=>new Promise(setImmediate);
const clone=value=>JSON.parse(JSON.stringify(value));
const show={id:'pod',title:'The Local Show',artworkUrl:'https://art.example/show',feedUrl:'https://feeds.example/show',source:'apple',addedAt:1};
const episode={id:'ep',podcastId:'pod',title:'An episode',audioUrl:'https://audio.example/ep',durationSeconds:600};
const pin={id:'pin',podcastId:'pod',episodeId:'ep',positionSeconds:120,endSeconds:150,title:'An important point',note:'Remember this detail.',createdAt:1,episodeTitle:'An episode',audioUrl:episode.audioUrl,durationSeconds:600};
const helpers=()=>load('src/lib/landscapePins.ts');

test('landscape pin rows match both identities, deduplicate and sort without mutating stored records',()=>{
 const h=helpers(),input={pod:[{...pin,id:'later',positionSeconds:300},{...pin},{...pin},{...pin,id:'wrongEpisode',episodeId:'other'},{...pin,id:'wrongPodcast',podcastId:'elsewhere'}]};
 const before=clone(input);
 assert.deepEqual(h.pinsForPlayingEpisode(input,'pod','ep').map(x=>x.id),['pin','later']);
 assert.deepEqual(input,before);
 assert.deepEqual(h.pinsForPlayingEpisode(input,'missing','ep'),[]);
});

test('landscape pin progress is clip-relative and safely clamps invalid saved values',()=>{
 const h=helpers();
 assert.equal(h.pinClipLength(pin),30);assert.equal(h.pinListenedPercent(pin,{pin:15}),50);
 assert.equal(h.pinListenedPercent(pin,{pin:2},'pin',27),90);
 assert.equal(h.pinListenedPercent(pin,{pin:120}),100);assert.equal(h.pinListenedPercent(pin,{pin:-2}),0);
 assert.equal(h.pinListenedPercent(pin,{pin:NaN}),0);assert.equal(h.pinListenedPercent({...pin,endSeconds:100},{pin:20}),0);
 assert.equal(h.pinClipLength({...pin,positionSeconds:-2}),0);
 assert.equal(h.formatPlayerTime(3661),'1:01:01');assert.equal(h.formatPlayerTime(Infinity),'0:00');
});

test('grouped landscape markers retain every valid pin and never invent a location for unknown duration',()=>{
 const h=helpers(),pins=[pin,{...pin,id:'near',positionSeconds:121},{...pin,id:'last',positionSeconds:600},{...pin,id:'negative',positionSeconds:-1},{...pin,id:'beyond',positionSeconds:601}];
 const groups=h.groupPinMarkers(pins,600,8);
 assert.deepEqual(groups.map(g=>g.pins.map(p=>p.id)),[['pin','near'],['last']]);
 assert.ok(groups.every(g=>g.bucket>=0&&g.bucket<8));assert.deepEqual(h.groupPinMarkers(pins,0),[]);
 assert.deepEqual(h.groupPinMarkers(pins,NaN),[]);assert.ok(h.groupPinMarkers([pin],600,500)[0].bucket<16);
});

async function fixture({layout='grandTouring',downloaded=true,initialPins={pod:[pin]},initialState={},readFailure=false}={}) {
 let renderer,preferences={landscapeLayout:layout,landscapeArtworkSize:'large',landscapeVisualizer:'waveform',landscapeAnimations:true,landscapePinMarkers:true};
 let dimensions={width:844,height:390},stored=clone(initialPins),capture={status:'idle'},pendingPin=null,settingsListener,libraryListener,downloadListener;
 const backListeners=[];
 const calls=[],preferenceWrites=[],reads=[];
 const state={podcast:show,episode,pin:null,playing:true,positionSeconds:37,durationSeconds:600,
  pause:async()=>calls.push(['pause']),resume:async()=>calls.push(['resume']),skipBackward:async n=>calls.push(['back',n]),skipForward:async n=>calls.push(['forward',n]),
  nextMedia:async options=>calls.push(['next',options]),previousMedia:async()=>calls.push(['previous']),seekTo:async n=>calls.push(['seek',n]),
  playPin:async(...args)=>calls.push(['playPin',...args]),play:async(...args)=>calls.push(['play',...args]),setPinQueue:()=>{throw Error('Landscape must not rebuild queues');},...initialState};
 const h=helpers();
 const Component=load('src/components/player/LandscapePlayer.tsx',{
  react:React,
  'react-native':{View:'View',Text:'Text',Pressable:'Pressable',ScrollView:'ScrollView',BackHandler:{addEventListener:(_name,listener)=>{backListeners.push(listener);return {remove:()=>{const index=backListeners.indexOf(listener);if(index>=0)backListeners.splice(index,1);}};}},StyleSheet:{create:x=>x,absoluteFill:{position:'absolute'},absoluteFillObject:{position:'absolute'}},useWindowDimensions:()=>dimensions},
  'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:10,bottom:10,left:20,right:20})},
  '@expo/vector-icons':{Ionicons:'Icon',FontAwesome:'Thumbtack'},'expo-linear-gradient':{LinearGradient:'Gradient'},
  '../../theme/ThemeProvider':{useTheme:()=>({isDark:true,textPrimary:'#fff',textSecondary:'#ccc',textTertiary:'#aaa',brandPrimary:'#0cc',error:'#e55',appBackground:'#111',surfaceVariant:'#222',divider:'#333'})},
  '../../theme/themes':{getMetalPalette:()=>({panel:['#111','#222']})},
  '../../state/player':{usePlayer:()=>state},
  '../../state/pins':{usePins:()=>({pins:stored,pendingPin,captureState:capture,startCapture:(...args)=>calls.push(['startCapture',...args]),endCapture:n=>calls.push(['endCapture',n]),dismissPending:()=>calls.push(['dismissCapture'])})},
  '../../state/library':{getAllPins:async()=>{if(readFailure)throw Error('storage unavailable');return clone(stored);},subscribeLibrary:listener=>{libraryListener=listener;return()=>{libraryListener=undefined;};}},
  '../../state/downloads':{getDownload:id=>downloaded?{episodeId:id,status:'done'}:undefined,getPlaybackUri:id=>'file:///offline/'+id+'.mp3',subscribeDownloads:listener=>{downloadListener=listener;return()=>{downloadListener=undefined;};}},
  '../../state/settings':{getSettings:async()=>({skipBackwardSeconds:11,skipForwardSeconds:47}),subscribeSettings:listener=>{settingsListener=listener;return()=>{settingsListener=undefined;};}},
  '../../lib/storage':{readJson:async(key,fallback)=>{reads.push(key);return key==='PIN_PLAYBACK'?{pin:6}:fallback;}},
  '../../state/playerCustomization':{usePlayerCustomization:()=>preferences,updatePlayerCustomization:async patch=>{preferenceWrites.push(patch);preferences={...preferences,...patch};}},
  '../../lib/landscapePins':h,
  '../SeekBar':{default:props=>React.createElement('SeekBar',props)},
  '../SharePinSheet':{useSharePin:()=>({openSharePin:pin=>calls.push(['sharePin',pin])})},
  '../Metal':{MetalSurface:props=>React.createElement('Surface',props,props.children)},
  './PlayerArtwork':{default:props=>React.createElement('Artwork',props)},
  './PlayerControls':{
   PlayerTransport:props=>React.createElement('Transport',props),
   PlayerActionButton:props=>React.createElement('Pressable',props,React.createElement('Text',null,props.label)),
  },
 }).default;
 const props={onExit:()=>calls.push(['exit']),onOpenPins:()=>calls.push(['openPins']),onOpenCustomization:()=>calls.push(['customize'])};
 const rerender=async()=>act(async()=>{renderer.update(React.createElement(Component,props));await flush();});
 await act(async()=>{renderer=create(React.createElement(Component,props));await flush();});
 return {renderer,state,calls,reads,preferenceWrites,
  get:id=>renderer.root.findAllByType('Pressable').find(n=>n.props.testID===id),
  texts:()=>renderer.root.findAllByType('Text').map(n=>n.children.join('')),
  async press(id){const button=this.get(id);assert.ok(button,'Missing '+id);await act(async()=>{button.props.onPress();await flush();});},
  async update(patch={},prefs={}){Object.assign(state,patch);preferences={...preferences,...prefs};await rerender();},
  async setCapture(value,pending=value.status==='marking'?{episode:state.episode,podcast:state.podcast,startSeconds:value.startSeconds,endSeconds:value.startSeconds}:null){capture=value;pendingPin=pending;await rerender();},
  async rotate(width,height){dimensions={width,height};await rerender();},
  async hardwareBack(){let handled=false;await act(async()=>{for(const listener of [...backListeners].reverse()){if(listener()){handled=true;break;}}await flush();});return handled;},
  backListenerCount:()=>backListeners.length,
  async replacePins(value){stored=clone(value);await act(async()=>{libraryListener?.();await flush();});},
  async settings(value){await act(async()=>{settingsListener?.(value);await flush();});},
  subscriptions:()=>({settings:!!settingsListener,library:!!libraryListener,downloads:!!downloadListener}),
  async close(){await act(async()=>renderer.unmount());},
 };
}

test('landscape layouts share configured transport and existing next/previous commands without queue or engine ownership',async()=>{
 const f=await fixture();try{
  const controls=f.renderer.root.findByType('Transport');
  assert.equal(controls.props.backwardSeconds,11);assert.equal(controls.props.forwardSeconds,47);
  await act(async()=>{controls.props.onBackward();await flush();});await act(async()=>{controls.props.onForward();await flush();});
  await act(async()=>{controls.props.onToggle();await flush();});
  await f.press('landscape-next');await f.press('landscape-previous');
  assert.deepEqual(f.calls,[['back',11],['forward',47],['pause'],['next',{autoplay:true}],['previous']]);
  assert.deepEqual(new Set(f.reads),new Set(['PIN_PLAYBACK']));
 }finally{await f.close();}
});

test('rotation and layout changes preserve active playback and capture in Road mode',async()=>{
 const f=await fixture();try{
  await f.setCapture({status:'marking',startSeconds:20});
  await f.press('landscape-layout-road');assert.deepEqual(f.preferenceWrites,[{landscapeLayout:'road'}]);
  await f.update({}, {landscapeLayout:'road'});await f.rotate(932,430);
  assert.deepEqual(f.calls,[]);assert.equal(f.renderer.root.findAllByType('Visualizer').length,0);
  assert.equal(f.get('landscape-capture').props.label,'Finish Pin');
  await f.press('landscape-capture');assert.deepEqual(f.calls,[['endCapture',37]]);
  assert.equal(f.renderer.root.findByType('Transport').props.primarySize,104);
 }finally{await f.close();}
});

test('landscape capture uses current full episode and is disabled for bounded pins and audiobook chapters',async()=>{
 const f=await fixture();try{
  await f.press('landscape-capture');assert.deepEqual(f.calls,[['startCapture',37,episode,show]]);
  await f.update({pin});assert.equal(f.get('landscape-capture').props.disabled,true);
  await f.update({pin:null,episode:{...episode,mediaKind:'audiobook'}});assert.equal(f.get('landscape-capture').props.disabled,true);
  assert.equal(f.calls.length,1);
 }finally{await f.close();}
});

test('Pin Command shows only current episode pins, existing notes and clip-relative listening progress',async()=>{
 const f=await fixture({layout:'pinCommand',initialPins:{pod:[pin,{...pin,id:'other',episodeId:'other'}]}});try{
  assert.equal(f.renderer.root.findAllByType('Text').find(n=>n.props.testID==='landscape-pin-count').children.join(''),'1');
  assert.ok(f.texts().includes('20%'));assert.ok(f.texts().some(t=>t.includes('Remember this detail.')));
  await f.update({pin,positionSeconds:15,durationSeconds:30});assert.ok(f.texts().includes('50%'));
  const seek=f.renderer.root.findByType('SeekBar');assert.equal(seek.props.duration,30);assert.match(seek.props.label,/within saved pin/);
  await act(async()=>seek.props.onSeek(29));assert.deepEqual(f.calls,[['seek',29]]);
 }finally{await f.close();}
});

test('inspecting a pin or marker does not play; explicit Play clip uses the existing bounded player and source',async()=>{
 const f=await fixture({layout:'pinCommand'});try{
  await f.press('landscape-pin-pin');assert.deepEqual(f.calls,[]);assert.ok(f.texts().includes(pin.note));
  await f.press('landscape-play-pin-pin');
  assert.equal(f.calls[0][0],'dismissCapture');assert.equal(f.calls[1][0],'playPin');
  assert.deepEqual(f.calls[1].slice(1),[show,episode,'file:///offline/ep.mp3',pin]);
  assert.ok(!f.calls.some(x=>x[0]==='play'||x[0]==='seek'));
 }finally{await f.close();}
});

test('missing pin audio routes to existing Pins recovery and never starts playback or a download',async()=>{
 const f=await fixture({layout:'pinCommand',downloaded:false});try{
  await f.press('landscape-pin-pin');assert.equal(f.get('landscape-play-pin-pin').props.disabled,true);
  await f.press('landscape-inspector-open-pins');assert.deepEqual(f.calls,[['openPins']]);
 }finally{await f.close();}
});

test('marker seeking is explicit in episode mode; clip mode requires an explicit return at its own saved progress first',async()=>{
 const f=await fixture({layout:'pinCommand'});try{
  const marker=f.renderer.root.findAllByType('Pressable').find(n=>String(n.props.testID).startsWith('landscape-marker-'));
  assert.ok(marker);await act(async()=>marker.props.onPress());assert.deepEqual(f.calls,[]);
  await f.press('landscape-seek-pin-pin');assert.deepEqual(f.calls,[['seek',120]]);
  f.calls.length=0;await f.update({pin,positionSeconds:5,durationSeconds:30});await f.press('landscape-pin-pin');
  assert.equal(f.get('landscape-seek-pin-pin'),undefined);assert.ok(f.texts().some(t=>t.includes('own')||t.includes('saved position')));
  await f.press('landscape-return-episode-pin');assert.deepEqual(f.calls,[['dismissCapture'],['play',show,episode,'file:///offline/ep.mp3']]);
  assert.ok(!f.calls.some(x=>x[0]==='seek'));
 }finally{await f.close();}
});

test('pin subscriptions refresh without polling and are released with settings/download subscriptions on unmount',async()=>{
 const f=await fixture({layout:'pinCommand',initialPins:{}});try{
  assert.ok(f.texts().includes('Keep the good parts.'));assert.deepEqual(f.subscriptions(),{settings:true,library:true,downloads:true});
  await f.replacePins({pod:[pin]});assert.ok(f.get('landscape-pin-pin'));
 }finally{await f.close();}
 assert.deepEqual(f.subscriptions(),{settings:false,library:false,downloads:false});
});

test('unknown duration and pin-load failure remain usable without inventing progress or triggering playback',async()=>{
 const f=await fixture({layout:'pinCommand',readFailure:true,initialState:{durationSeconds:0,positionSeconds:0}});try{
  assert.ok(f.texts().some(t=>t.includes('Saved pins could not be loaded')));
  assert.equal(f.renderer.root.findByType('SeekBar').props.duration,0);
  assert.ok(f.texts().includes('Duration unavailable')||f.texts().some(t=>t.includes('Duration unavailable')));
  assert.ok(!f.texts().join(' ').includes('NaN'));assert.deepEqual(f.calls,[]);
  await f.press('landscape-open-pins');assert.deepEqual(f.calls,[['openPins']]);
  await f.press('landscape-exit');assert.deepEqual(f.calls.at(-1),['exit']);
 }finally{await f.close();}
});


test('finishing landscape capture rejects changed episode or podcast identity without recording mismatched timestamps',async()=>{
 const f=await fixture();try{
  await f.setCapture({status:'marking',startSeconds:20});
  await f.update({episode:{...episode,id:'next-episode'},positionSeconds:4});
  await f.press('landscape-capture');assert.deepEqual(f.calls,[['dismissCapture']]);
  f.calls.length=0;
  await f.update({episode,podcast:show,positionSeconds:37});
  await f.setCapture({status:'marking',startSeconds:20});
  await f.update({podcast:{...show,id:'different-podcast'}});
  await f.press('landscape-capture');assert.deepEqual(f.calls,[['dismissCapture']]);
  f.calls.length=0;
  await f.update({podcast:show});await f.setCapture({status:'marking',startSeconds:20},null);
  await f.press('landscape-capture');assert.deepEqual(f.calls,[['dismissCapture']]);
  assert.ok(!f.calls.some(call=>call[0]==='endCapture'||call[0]==='play'||call[0]==='pause'));
 }finally{await f.close();}
});

test('Android Back closes landscape pin details first and releases its listener after close or unmount',async()=>{
 const f=await fixture({layout:'pinCommand'});try{
  assert.equal(await f.hardwareBack(),false);assert.equal(f.backListenerCount(),0);
  await f.press('landscape-pin-pin');assert.ok(f.get('landscape-play-pin-pin'));assert.equal(f.backListenerCount(),1);
  assert.equal(await f.hardwareBack(),true);assert.equal(f.get('landscape-play-pin-pin'),undefined);
  assert.equal(f.backListenerCount(),0);assert.deepEqual(f.calls,[]);
  assert.equal(await f.hardwareBack(),false);
  await f.press('landscape-pin-pin');assert.equal(f.backListenerCount(),1);
 }finally{await f.close();}
 assert.equal(f.backListenerCount(),0);
});

test('every landscape layout ignores legacy graphics settings and preserves artwork, real progress and seeking',async()=>{
 for(const layout of ['grandTouring','road','pinCommand'])for(const effect of ['waveform','spectrum','progress','off']){
  const f=await fixture({layout});try{
   const artworkSize=f.renderer.root.findByType('Artwork').props.size;
   await f.update({}, {landscapeVisualizer:effect,landscapeAnimations:true});
   assert.equal(f.renderer.root.findByType('Artwork').props.size,artworkSize);
   for(const [width,height]of [[640,360],[1280,720]]){
    await f.rotate(width,height);await f.update({positionSeconds:300});
    assert.equal(f.renderer.root.findAllByType('Visualizer').length,0);
    assert.ok(!f.texts().some(text=>/VISUAL EFFECT|PLAYBACK PROGRESS/.test(text)));
    assert.ok(f.texts().some(text=>text.includes('50%')));
    assert.ok(f.get('landscape-capture'));assert.ok(f.get('landscape-next'));
    const seek=f.renderer.root.findByType('SeekBar');assert.equal(seek.props.position,300);assert.equal(seek.props.duration,600);
    assert.deepEqual(f.calls,[]);
   }
   await act(async()=>f.renderer.root.findByType('SeekBar').props.onSeek(240));assert.deepEqual(f.calls,[['seek',240]]);
  }finally{await f.close();}
 }
});

test('landscape saved Pin inspector opens sharing without altering playback, capture or queues',async()=>{
 const f=await fixture({layout:'pinCommand'});try{await f.press('landscape-pin-pin');assert.deepEqual(f.calls,[]);await f.press('landscape-share-pin-pin');assert.deepEqual(f.calls,[['sharePin',pin]]);}finally{await f.close();}
});
