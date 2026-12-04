const {test}=require('node:test'),assert=require('node:assert/strict'),React=require('react'),{create,act}=require('react-test-renderer'),load=require('./load-typescript.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;
const flush=()=>new Promise(setImmediate);
async function fixture({wide=false,enabled=true,path='/downloads',pendingPreferences=false,hasEpisode=true}={}) {
  let dimensions=wide?{width:844,height:390}:{width:390,height:844},pathname=path,preferences={landscapeEnabled:enabled};
  const calls=[],nav=[],activeChanges=[];let appListener,backListener,resolvePreferences,mounts=0;
  const player={episode:hasEpisode?{id:'episode'}:null,podcast:{id:'pod'},playing:true,pin:null};
  for(const method of ['play','playPin','pause','resume','seekTo','nextMedia','release'])player[method]=()=>calls.push(method);
  const Mini=props=>{React.useEffect(()=>{mounts++;return()=>{mounts--;};},[]);const[state,setState]=React.useState('collapsed');return React.createElement('Dock',{...props,state,expand:()=>setState('expanded')});};
  const api=load('src/components/player/PlayerHost.tsx',{
    'react-native':{View:'View',StatusBar:'StatusBar',StyleSheet:{absoluteFillObject:{position:'absolute',top:0,bottom:0,left:0,right:0}},useWindowDimensions:()=>dimensions,
      AppState:{currentState:'active',addEventListener:(_event,fn)=>{appListener=fn;return{remove(){appListener=undefined;}};}},
      BackHandler:{addEventListener:(_event,fn)=>{backListener=fn;return{remove(){backListener=undefined;}};}}},
    'expo-router':{usePathname:()=>pathname,useRouter:()=>({push:route=>nav.push(['push',route]),dismissTo:route=>nav.push(['dismissTo',route])})},
    '../../state/player':{usePlayer:()=>player},'../../theme/ThemeProvider':{useTheme:()=>({appBackground:'#123'})},
    '../../state/playerCustomization':{usePlayerCustomization:()=>preferences,getPlayerCustomization:()=>pendingPreferences?new Promise(resolve=>{resolvePreferences=resolve;}):Promise.resolve(preferences)},
    '../MiniPlayer':{default:Mini},'./LandscapePlayer':{default:props=>React.createElement('Console',props)},
  }).default;
  let renderer;const render=()=>React.createElement(api,{onLandscapeActiveChange:value=>activeChanges.push(value)});
  await act(async()=>{renderer=create(render());await flush();});
  const update=async()=>{await act(async()=>{renderer.update(render());await flush();});};
  return{renderer,calls,nav,activeChanges,dock:()=>renderer.root.findByType('Dock'),console:()=>renderer.root.findAllByType('Console')[0],mounts:()=>mounts,
    async rotate(wide){dimensions=wide?{width:844,height:390}:{width:390,height:844};await update();},
    async route(next){pathname=next;await update();},async preferences(patch){preferences={...preferences,...patch};await update();},
    async background(value){await act(async()=>appListener(value));},async back(){await act(async()=>backListener?.());},
    async load(){await act(async()=>{resolvePreferences?.(preferences);await flush();});},
    async close(){await act(async()=>renderer.unmount());assert.equal(appListener,undefined);assert.equal(backListener,undefined);},
  };
}
test('rotation keeps one portrait player mounted, preserves expansion and never calls the audio controller',async()=>{
 const f=await fixture();try{
  await act(async()=>f.dock().props.expand());assert.equal(f.dock().props.state,'expanded');
  for(let n=0;n<20;n++) {await f.rotate(true);assert.ok(f.console());assert.equal(f.dock().props.hidden,true);await f.rotate(false);assert.equal(f.console(),undefined);assert.equal(f.dock().props.state,'expanded');}
  assert.equal(f.mounts(),1);assert.deepEqual(f.calls,[]);
 }finally{await f.close();}assert.equal(f.mounts(),0);
});
test('landscape exit and Android Back reveal the app; explicit expand reopens the console',async()=>{
 const f=await fixture({wide:true});try{
  assert.ok(f.console());await act(async()=>f.console().props.onExit());assert.equal(f.console(),undefined);assert.equal(f.dock().props.hidden,false);
  await act(async()=>f.dock().props.onOpenLandscape());assert.ok(f.console());await f.back();assert.equal(f.console(),undefined);
  await f.rotate(false);await f.rotate(true);assert.ok(f.console());assert.deepEqual(f.calls,[]);
 }finally{await f.close();}
});
test('disabling automatic landscape permits explicit entry and does not cover customization',async()=>{
 const f=await fixture({wide:true,enabled:false});try{
  assert.equal(f.console(),undefined);await act(async()=>f.dock().props.onOpenLandscape());assert.ok(f.console());
  await act(async()=>f.console().props.onOpenCustomization());assert.deepEqual(f.nav,[['push','/player-customization']]);
  await f.route('/player-customization');assert.equal(f.console(),undefined);assert.equal(f.dock().props.hidden,true);
  await f.route('/downloads');assert.ok(f.console());assert.deepEqual(f.calls,[]);
 }finally{await f.close();}
});
test('no early landscape activation before saved preferences load; background rendering suspends without stopping audio',async()=>{
 const f=await fixture({wide:true,pendingPreferences:true});try{
  assert.equal(f.console(),undefined);await f.load();assert.ok(f.console());
  await f.background('background');assert.equal(f.console(),undefined);assert.equal(f.dock().props.hidden,true);
  await f.background('active');assert.ok(f.console());assert.deepEqual(f.calls,[]);
 }finally{await f.close();}
});
test('Pin recovery opens existing Pins through bounded navigation and leaves the audio owner untouched',async()=>{
 const f=await fixture({wide:true});try{
  await act(async()=>f.console().props.onOpenPins());assert.deepEqual(f.nav,[['dismissTo','/pins']]);
  await f.route('/pins');assert.equal(f.console(),undefined);assert.equal(f.dock().props.hidden,false);assert.deepEqual(f.calls,[]);
 }finally{await f.close();}
});
test('non-tab routes hide presentation',async()=>{
 const f=await fixture({wide:true,path:'/settings'});try{assert.equal(f.console(),undefined);assert.equal(f.dock().props.hidden,true);await f.route('/audiobooks/categories');assert.ok(f.console());assert.deepEqual(f.calls,[]);}finally{await f.close();}
});


test('no selected episode keeps landscape closed and leaves an idle portrait dock',async()=>{
 const f=await fixture({wide:true,hasEpisode:false});try{
  assert.equal(f.console(),undefined);assert.equal(f.dock().props.hidden,false);
  assert.equal(f.dock().props.onOpenLandscape,undefined);assert.deepEqual(f.calls,[]);
 }finally{await f.close();}
});
