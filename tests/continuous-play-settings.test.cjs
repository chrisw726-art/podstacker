const {test}=require('node:test'),assert=require('node:assert/strict'),React=require('react'),{create,act}=require('react-test-renderer'),load=require('./load-typescript.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;const flush=()=>new Promise(setImmediate),clone=value=>JSON.parse(JSON.stringify(value));
function settingsFixture(initial={}){
 let saved=initial,fail=false;const writes=[];
 const api=load('src/state/settings.ts',{'../lib/storage':{KEYS:{SETTINGS:'settings'},readJson:async()=>saved===undefined?undefined:clone(saved),writeJson:async(key,value)=>{await flush();if(fail){fail=false;throw Error('storage unavailable');}writes.push(key);saved=clone(value);}}});
 return{api,writes,get saved(){return saved;},failNext(){fail=true;}};
}
test('Continuous Play defaults on for old or malformed settings and honors explicit off without migration writes',async()=>{
 for(const value of [undefined,null,[],false,'corrupt',{}, {continuousPlay:'false'}, {continuousPlay:0}, {continuousPlay:true}, {continuousPlay:false}]){
  const f=settingsFixture(value);const result=await f.api.getSettings();assert.equal(result.continuousPlay,Boolean(value&&typeof value==='object'&&!Array.isArray(value)&&value.continuousPlay===false)?false:true);assert.deepEqual(f.writes,[]);
 }
});
test('Continuous Play persists both directions and serializes with independent settings without dropping prior preferences',async()=>{
 const initial={autoDeleteListenedDownloads:true,playerLayout:'rightThumb',skipForwardSeconds:47,skipBackwardSeconds:11,defaultDirectory:'podcastindex',futureSetting:{keep:'value'}};
 const f=settingsFixture(initial),events=[];f.api.subscribeSettings(value=>events.push(value.continuousPlay));
 await Promise.all([f.api.setContinuousPlay(false),f.api.setSkipIntervals(60,10),f.api.setAutoDeleteListenedDownloads(false)]);
 assert.equal(f.saved.continuousPlay,false);assert.equal(f.saved.autoDeleteListenedDownloads,false);assert.equal(f.saved.skipForwardSeconds,60);assert.equal(f.saved.skipBackwardSeconds,10);assert.equal(f.saved.playerLayout,'rightThumb');assert.deepEqual(f.saved.futureSetting,{keep:'value'});
 const restarted=settingsFixture(f.saved);assert.equal((await restarted.api.getSettings()).continuousPlay,false);
 await f.api.setContinuousPlay(true);assert.equal(f.saved.continuousPlay,true);assert.equal(f.saved.autoDeleteListenedDownloads,false);assert.equal(events.at(-1),true);assert.ok(f.writes.every(key=>key==='settings'));
});
test('a failed Continuous Play save leaves persisted state intact and later settings writes recover',async()=>{
 const f=settingsFixture({autoDeleteListenedDownloads:true}),events=[];f.api.subscribeSettings(value=>events.push(value));f.failNext();
 await assert.rejects(f.api.setContinuousPlay(false),/storage unavailable/);assert.equal((await f.api.getSettings()).continuousPlay,true);assert.equal(events.length,0);
 await f.api.setContinuousPlay(false);assert.equal((await f.api.getSettings()).continuousPlay,false);assert.equal(f.saved.autoDeleteListenedDownloads,true);assert.equal(events.length,1);
});
function menuModule(settings,calls){return load('src/components/AppMenu.tsx',{
 'react-native':{View:'View',Text:'Text',Pressable:'Pressable',ScrollView:'ScrollView',Modal:'Modal',Switch:'Switch',useWindowDimensions:()=>({height:844}),Alert:{alert:()=>calls.push('alert')}},
 'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:24,bottom:24})},'@expo/vector-icons':{Ionicons:'Icon'},'../theme/ThemeProvider':{useTheme:()=>({brandPrimary:'#2ab',textPrimary:'#fff',textSecondary:'#abc',divider:'#345'})},
 'expo-router':{useRouter:()=>({push:()=>{}})},'./EpisodeDeletionDialog':{useEpisodeDeletion:()=>({requestDeleteEpisodes:async()=>calls.push('delete')})},
 '../state/player':{usePlayer:()=>({play:()=>calls.push('play'),pause:()=>calls.push('pause'),resume:()=>calls.push('resume'),nextMedia:()=>calls.push('next'),releaseDownloadedSources:()=>calls.push('release')})},
 '../state/downloads':{getAllDownloads:()=>({}),clearAllDownloads:async()=>calls.push('delete')},'../state/settings':settings,'./Metal':{MetalSurface:p=>React.createElement('Surface',p,p.children)},
 }).default;}
test('hamburger Continuous Play is independently persisted and toggling never starts, pauses or changes playback',async()=>{
 const f=settingsFixture({continuousPlay:true,autoDeleteListenedDownloads:true}),calls=[];const Menu=menuModule(f.api,calls);let r;
 try{await act(async()=>{r=create(React.createElement(Menu,{visible:true,onClose(){},onThemes(){},onPlayerCustomization(){}}));await flush();});
  const toggle=id=>r.root.findAllByType('Switch').find(n=>n.props.testID===id);
  assert.equal(toggle('menu-continuous-play').props.value,true);assert.equal(toggle('menu-auto-delete').props.value,true);
  assert.match(r.root.findAllByType('Text').map(n=>n.children.join('')).join(' '),/Play the next unfinished episode in Downloads order\./);
  await act(async()=>{toggle('menu-continuous-play').props.onValueChange(false);await flush();});assert.equal(toggle('menu-continuous-play').props.value,false);assert.equal(toggle('menu-auto-delete').props.value,true);assert.equal(f.saved.continuousPlay,false);
  await act(async()=>{toggle('menu-auto-delete').props.onValueChange(false);await flush();});assert.equal(toggle('menu-auto-delete').props.value,false);assert.equal(toggle('menu-continuous-play').props.value,false);
  await act(async()=>{toggle('menu-continuous-play').props.onValueChange(true);await flush();});assert.equal(toggle('menu-continuous-play').props.value,true);assert.equal(f.saved.autoDeleteListenedDownloads,false);assert.deepEqual(calls,[]);
 }finally{if(r)await act(async()=>r.unmount());}
});
test('a late menu settings read cannot overwrite a newer Continuous Play subscription update',async()=>{
 let resolve,listener;const calls=[];
 const settings={getSettings:()=>new Promise(done=>{resolve=done;}),subscribeSettings:fn=>{listener=fn;return()=>{listener=undefined;};},setContinuousPlay:async()=>{},setAutoDeleteListenedDownloads:async()=>{}};
 const Menu=menuModule(settings,calls);let r;
 try{await act(async()=>{r=create(React.createElement(Menu,{visible:true,onClose(){},onThemes(){},onPlayerCustomization(){}}));});
  const toggle=()=>r.root.findAllByType('Switch').find(n=>n.props.testID==='menu-continuous-play');assert.equal(toggle().props.disabled,true);
  await act(async()=>listener({continuousPlay:false,autoDeleteListenedDownloads:true}));assert.equal(toggle().props.value,false);assert.equal(toggle().props.disabled,false);
  await act(async()=>{resolve({continuousPlay:true,autoDeleteListenedDownloads:false});await flush();});assert.equal(toggle().props.value,false);assert.deepEqual(calls,[]);
 }finally{if(r)await act(async()=>r.unmount());}assert.equal(listener,undefined);
});
