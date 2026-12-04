const {test}=require('node:test'),assert=require('node:assert/strict'),React=require('react'),{create,act}=require('react-test-renderer'),load=require('./load-typescript.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;
const flatten=value=>Object.assign({},...(Array.isArray(value)?value:[value]).filter(Boolean));
const episode={id:'first',title:'A long episode title',podcastId:'pod',audioUrl:'remote'};
const podcast={id:'pod',title:'Podcast',artworkUrl:'podcast-art'};
const flush=()=>new Promise(setImmediate);
async function fixture(width=390,height=844,initialLayout='standard') {
  const calls=[],keyboard={},responders=[],writes=[];let renderer,settingsReads=0,settingsListener,motionListener;
  let props={},currentTheme;
  let customization={portraitLayout:initialLayout,portraitArtworkSize:'large',portraitVisualizer:'waveform',portraitAnimations:true};
  let state={episode,podcast,pin:null,playing:false,positionSeconds:37,durationSeconds:100,
    pause:()=>calls.push(['pause']),resume:()=>calls.push(['resume']),skipBackward:n=>calls.push(['back',n]),skipForward:n=>calls.push(['forward',n]),nextMedia:async options=>{calls.push(['next',options]);},previousEpisode:async()=>{calls.push(['previous-episode']);},seekTo:n=>calls.push(['seek',n]),play:()=>calls.push(['play'])};
  let capture={status:'idle'},pending=null;
  const themes=load('src/theme/themes.ts');currentTheme=themes.themes.midnight;
  const native={View:'View',Text:'Text',Pressable:'Pressable',Image:'Image',ScrollView:'ScrollView',StyleSheet:{create:s=>s},
    useWindowDimensions:()=>({width,height}),LayoutAnimation:{configureNext(){calls.push(['layout-animation']);},Presets:{easeInEaseOut:{}}},
    AccessibilityInfo:{isReduceMotionEnabled:async()=>false,addEventListener:(_event,fn)=>{motionListener=fn;return{remove(){motionListener=undefined;}};}},
    Keyboard:{addListener:(name,fn)=>{keyboard[name]=fn;return{remove(){delete keyboard[name];}};}},
    PanResponder:{create:config=>{responders.push(config);return{panHandlers:{onTestPanRelease:config.onPanResponderRelease}};}}};
  const icons={Ionicons:'Icon',FontAwesome:'Thumbtack'},themeModule={useTheme:()=>currentTheme},gradient={LinearGradient:'Gradient'};
  const metal=load('src/components/Metal.tsx',{'react-native':native,'../theme/ThemeProvider':themeModule,'../theme/themes':themes,'@expo/vector-icons':icons,'expo-linear-gradient':gradient});
  const controls=load('src/components/player/PlayerControls.tsx',{'react-native':native,'../../theme/ThemeProvider':themeModule,'../../theme/themes':themes,'../Metal':metal,'@expo/vector-icons':icons,'expo-linear-gradient':gradient});
  const Component=load('src/components/MiniPlayer.tsx',{
    'react-native':native,'../theme/ThemeProvider':themeModule,'../theme/themes':themes,'../lib/playerGestures':load('src/lib/playerGestures.ts'),'./Metal':metal,
    './SeekBar':{default:p=>React.createElement('SeekBar',p,React.createElement('View',{testID:'player-progress',accessibilityValue:{now:p.duration>0?Math.min(100,Math.max(0,Math.round(p.position/p.duration*100))):0}}))},
    './player/PlayerControls':controls,
    './player/PlayerArtwork':{default:p=>React.createElement('Artwork',p)},
    '../state/player':{usePlayer:()=>state},'../state/pins':{usePins:()=>({captureState:capture,pendingPin:pending,startCapture:(...args)=>calls.push(['start',...args]),endCapture:n=>calls.push(['end',n]),dismissPending:()=>calls.push(['dismiss'])})},
    '../state/settings':{getSettings:async()=>{settingsReads++;return{skipForwardSeconds:47,skipBackwardSeconds:11};},subscribeSettings:fn=>{settingsListener=fn;return()=>{settingsListener=undefined;};}},
    '../state/playerCustomization':{usePlayerCustomization:()=>customization,updatePlayerCustomization:async patch=>{writes.push(patch);customization={...customization,...patch};renderer.update(React.createElement(Component,props));}},
    '@expo/vector-icons':icons,'expo-linear-gradient':gradient,'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0,bottom:34,left:0,right:0})},
  }).default;
  const render=async()=>{await act(async()=>{renderer.update(React.createElement(Component,props));await flush();});};
  await act(async()=>{renderer=create(React.createElement(Component,props));await flush();});calls.length=0;
  const get=id=>renderer.root.findAllByType('Pressable').find(n=>n.props.testID===id);
  return{renderer,calls,writes,keyboard,themes,get,swipe:()=>responders.at(-1),settingsReads:()=>settingsReads,subscribed:()=>Boolean(settingsListener),
    texts:()=>renderer.root.findAllByType('Text').map(n=>n.children.join('')),
    async press(id){assert.ok(get(id),'Missing '+id);await act(async()=>{get(id).props.onPress();await flush();});},
    async update(patch,marking){state={...state,...patch};if(marking)capture=marking;await render();},
    async pending(value){pending=value;await render();},
    async custom(patch){customization={...customization,...patch};await render();},
    async setProps(patch){props={...props,...patch};await render();},
    async resize(w,h){width=w;height=h;await render();},
    async theme(name){currentTheme=themes.themes[name];await render();},
    async reduceMotion(value){await act(async()=>motionListener(value));},
    async close(){await act(async()=>renderer.unmount());},
  };
}

test('compact Play/Pause and exact30-second skip stay immediately available in every playback mode',async()=>{
 for(const mode of ['podcast','pin','audiobook']){
  const f=await fixture();try{
   await f.update(mode==='pin'?{pin:{id:'pin',title:'Pin'}}:mode==='audiobook'?{episode:{...episode,mediaKind:'audiobook'},podcast:{...podcast,mediaKind:'audiobook'}}:{});
   assert.equal(f.get('player-forward-30').props.accessibilityLabel,'Forward 30 seconds');assert.equal(f.get('player-next'),undefined);
   await f.press('player-forward-30');assert.deepEqual(f.calls.at(-1),['forward',30]);
   await f.press('player-play-pause');assert.deepEqual(f.calls.at(-1),['resume']);
   await f.update({playing:true});await f.press('player-play-pause');assert.deepEqual(f.calls.at(-1),['pause']);
   assert.equal(flatten(f.get('player-forward-30').props.style({pressed:false})).width,52);
   assert.equal(flatten(f.get('player-play-pause').props.style({pressed:false})).width,56);
  }finally{await f.close();}
 }
});

test('compact capture finish is separate from fixed30-second skip and preserves start/end context',async()=>{
 const f=await fixture();try{
  await f.press('player-expand');await f.press('player-capture');assert.deepEqual(f.calls.filter(c=>c[0]==='start'),[['start',37,episode,podcast]]);
  await f.update({positionSeconds:52},{status:'marking',startSeconds:37});await f.press('player-collapse');
  assert.ok(f.get('player-forward-30'));assert.ok(f.get('player-play-pause'));assert.ok(f.get('player-compact-finish'));
  await f.press('player-forward-30');assert.deepEqual(f.calls.at(-1),['forward',30]);
  await f.press('player-compact-finish');assert.deepEqual(f.calls.at(-1),['end',52]);
  assert.equal(flatten(f.get('player-compact-finish').props.style({pressed:false})).minHeight,44);
 }finally{await f.close();}
});

test('expanded transport preserves configured skip intervals and Next remains a distinct controller command',async()=>{
 const f=await fixture();try{
  await f.press('player-expand');f.calls.length=0;
  await f.press('player-rewind');await f.press('player-forward');await f.press('player-play-pause');await f.press('player-next-episode');
  assert.deepEqual(f.calls,[['back',11],['forward',47],['resume'],['next',{autoplay:true}]]);
  assert.equal(f.get('player-next-episode').props.accessibilityLabel,'Next episode');assert.equal(f.get('player-next'),undefined);
  const play=flatten(f.get('player-play-pause').props.style({pressed:false}));const skip=flatten(f.get('player-rewind').props.style({pressed:false}));assert.ok(play.width>skip.width);
 }finally{await f.close();}
});

test('pin and audiobook modes keep capture disabled and retain their own explicit Next commands',async()=>{
 for(const mode of ['pin','audiobook']){
  const f=await fixture();try{
   await f.press('player-expand');await f.update(mode==='pin'?{pin:{id:'pin',title:'Saved clip'}}:{episode:{...episode,mediaKind:'audiobook'},podcast:{...podcast,mediaKind:'audiobook'}},{status:'marking',startSeconds:1});
   assert.ok(f.calls.some(c=>c[0]==='dismiss'));assert.equal(f.get('player-capture').props.disabled,true);
   await f.press('player-capture');assert.ok(!f.calls.some(c=>c[0]==='start'||c[0]==='end'));
   assert.equal(f.get('player-next').props.accessibilityLabel,mode==='pin'?'Next pin':'Next chapter');
   await f.press('player-next');assert.deepEqual(f.calls.at(-1),['next',{autoplay:true}]);
  }finally{await f.close();}
 }
});

test('thumb layouts use prominent square artwork and mirrored control placement without audio calls',async()=>{
 for(const [width,height]of [[320,568],[390,844],[412,915]]){
  const f=await fixture(width,height);try{
   await f.press('player-expand');f.calls.length=0;
   for(const [layout,direction]of [['rightThumb','row'],['leftThumb','row-reverse']]){
    await f.press('player-layout-'+layout);
    const body=f.renderer.root.findAllByType('View').find(n=>n.props.testID==='player-body-'+layout);
    assert.equal(body.props.style.flexDirection,direction);
    const art=f.renderer.root.findByType('Artwork');assert.ok(art.props.size>=140);assert.ok(art.props.size>width*.42&&art.props.size<width*.60);
    assert.equal(art.props.episode,stateEpisode(episode));assert.equal(art.props.podcast,podcast);
    const transport=f.renderer.root.findAllByType('View').find(n=>n.props.testID==='player-transport');assert.equal(transport.props.style.flexDirection,'column');
    assert.ok(flatten(f.get('player-capture').props.style({pressed:false})).height>=44);assert.ok(flatten(f.get('player-next-episode').props.style({pressed:false})).height>=44);
    assert.equal(f.renderer.root.findAllByType('Visualizer').length,0);assert.deepEqual(f.calls,[]);
   }
   assert.deepEqual(f.writes,[{portraitLayout:'rightThumb'},{portraitLayout:'leftThumb'}]);
  }finally{await f.close();}
 }
});
function stateEpisode(value){return value;}

test('legacy graphics preferences never render effects while portrait artwork and real progress remain usable',async()=>{
 for(const layout of ['standard','rightThumb','leftThumb'])for(const effect of ['waveform','spectrum','progress','off']){
  const f=await fixture(390,844,layout);try{
   await f.press('player-expand');f.calls.length=0;const large=f.renderer.root.findByType('Artwork').props.size;
   await f.custom({portraitArtworkSize:'small',portraitVisualizer:effect,portraitAnimations:true});
   assert.ok(f.renderer.root.findByType('Artwork').props.size<large);
   await f.update({playing:true,positionSeconds:68});
   assert.equal(f.renderer.root.findAllByType('Visualizer').length,0);
   assert.ok(!f.texts().some(text=>/VISUAL EFFECT|PLAYBACK PROGRESS/.test(text)));
   assert.equal(f.renderer.root.findByType('SeekBar').props.position,68);
   assert.ok(f.texts().includes('68% played'));
   assert.ok(f.get('player-play-pause'));assert.ok(f.get('player-capture'));
   assert.deepEqual(f.calls,[]);
  }finally{await f.close();}
 }
});

test('expanded seeks preview live timing and delegate to bounded controller while blocking panel swipe',async()=>{
 const f=await fixture();try{
  await f.press('player-expand');f.calls.length=0;const slider=()=>f.renderer.root.findByType('SeekBar');
  await act(async()=>slider().props.onPreview(75));assert.ok(f.texts().includes('1:15'));
  slider().props.onInteractionChange(true);assert.equal(f.swipe().onMoveShouldSetPanResponderCapture(null,{dx:0,dy:70,numberActiveTouches:1}),false);
  await act(async()=>slider().props.onSeek(75));assert.deepEqual(f.calls,[['seek',75]]);
  slider().props.onInteractionChange(false);await act(async()=>slider().props.onPreview(null));assert.ok(f.texts().includes('0:37'));
 }finally{await f.close();}
});

test('vertical expand/collapse gestures do not invoke playback and horizontal movements are ignored',async()=>{
 const f=await fixture();try{
  const pan=f.swipe();assert.equal(pan.onStartShouldSetPanResponder(),false);
  assert.equal(pan.onMoveShouldSetPanResponderCapture(null,{dx:60,dy:-10,numberActiveTouches:1}),false);
  assert.equal(pan.onMoveShouldSetPanResponderCapture(null,{dx:0,dy:-60,vy:-1,numberActiveTouches:1}),true);
  await act(async()=>pan.onPanResponderRelease(null,{dx:0,dy:-60,vy:-1,numberActiveTouches:0}));assert.ok(f.get('player-collapse'));
  f.calls.length=0;await act(async()=>f.swipe().onPanResponderRelease(null,{dx:0,dy:70,vy:1,numberActiveTouches:0}));assert.ok(f.get('player-expand'));
  assert.ok(!f.calls.some(c=>['play','resume','pause','start','end','next'].includes(c[0])));
 }finally{await f.close();}
});

test('root landscape coverage and keyboard hiding preserve portrait expansion and active capture',async()=>{
 const f=await fixture(390,844,'rightThumb');try{
  await f.press('player-expand');await f.update({playing:true,positionSeconds:51},{status:'marking',startSeconds:37});f.calls.length=0;
  await f.setProps({hidden:true});assert.equal(f.renderer.toJSON(),null);
  await f.setProps({hidden:false});assert.ok(f.get('player-collapse'));assert.equal(f.get('player-play-pause').props.accessibilityLabel,'Pause');assert.ok(f.texts().includes('0:51'));
  await act(async()=>f.keyboard.keyboardDidShow());assert.equal(f.renderer.toJSON(),null);
  await act(async()=>f.keyboard.keyboardDidHide());assert.ok(f.get('player-collapse'));assert.deepEqual(f.calls,[]);
  assert.equal(f.settingsReads(),1);
 }finally{await f.close();}
});

test('landscape expansion callback leaves portrait expansion state intact',async()=>{
 const f=await fixture();try{
  await f.press('player-expand');let opened=0;
  await f.resize(844,390);await f.setProps({onOpenLandscape:()=>opened++});f.calls.length=0;
  assert.ok(f.get('player-expand'));await f.press('player-expand');assert.equal(opened,1);assert.deepEqual(f.calls,[]);
  await f.setProps({onOpenLandscape:undefined});await f.resize(390,844);assert.ok(f.get('player-collapse'));
 }finally{await f.close();}
});

test('theme changes update portrait chrome without restarting or pausing audio',async()=>{
 const f=await fixture();try{
  await f.press('player-expand');f.calls.length=0;
  for(const name of ['burgundy','forest','amber','copper','teal','light']){
   await f.theme(name);const footer=f.renderer.root.findAllByType('View').find(n=>n.props.testID==='player-footer');assert.equal(footer.props.style.backgroundColor,f.themes.themes[name].appBackground);
   assert.ok(f.renderer.root.findAllByType('Gradient').some(n=>n.props.colors===f.themes.themes[name].metal.panel));
  }
  assert.deepEqual(f.calls,[]);
 }finally{await f.close();}
});

test('reduced-motion and animation preferences prevent expansion animation without changing playback',async()=>{
 const f=await fixture();try{
  await f.reduceMotion(true);await f.press('player-expand');assert.ok(!f.calls.some(c=>c[0]==='layout-animation'));assert.equal(f.renderer.root.findAllByType('Visualizer').length,0);
  await f.press('player-collapse');await f.reduceMotion(false);await f.custom({portraitAnimations:false});f.calls.length=0;
  await f.press('player-expand');assert.deepEqual(f.calls,[]);
 }finally{await f.close();}
});

test('unknown durations and invalid reported positions stay safe in the compact timeline',async()=>{
 const f=await fixture();try{
  await f.update({positionSeconds:NaN,durationSeconds:0});assert.ok(f.texts().includes('--:--'));assert.ok(f.texts().includes('0%'));
  const progress=f.renderer.root.findAllByType('View').find(n=>n.props.testID==='player-progress');assert.equal(progress.props.accessibilityValue.now,0);
  await f.update({positionSeconds:200,durationSeconds:100});assert.ok(f.texts().includes('100%'));assert.deepEqual(f.calls,[]);
 }finally{await f.close();}
});

test('customization shortcut is presentation-only and listeners are released on unmount',async()=>{
 const f=await fixture();let opened=0;
 await f.setProps({onOpenCustomization:()=>opened++});await f.press('player-expand');f.calls.length=0;
 await f.press('player-customize');assert.equal(opened,1);assert.deepEqual(f.calls,[]);assert.equal(f.subscribed(),true);
 await f.close();assert.equal(f.subscribed(),false);assert.deepEqual(Object.keys(f.keyboard),[]);
});


test('capture survives presentation changes but cannot finish with a different episode or podcast',async()=>{
 for(const next of [{episode:{...episode,id:'second'}},{podcast:{...podcast,id:'other'}}]){
  const f=await fixture(390,844,'rightThumb');try{
   await f.press('player-expand');
   await f.update({positionSeconds:42},{status:'marking',startSeconds:37});
   await f.pending({episode,podcast,startSeconds:37,endSeconds:37});f.calls.length=0;
   await f.setProps({hidden:true});await f.resize(844,390);await f.resize(390,844);await f.setProps({hidden:false});
   assert.deepEqual(f.calls,[]);assert.ok(f.get('player-capture'));
   await f.update(next);assert.ok(f.calls.some(call=>call[0]==='dismiss'));
   f.calls.length=0;await f.press('player-capture');
   assert.deepEqual(f.calls,[['dismiss']]);
  }finally{await f.close();}
 }
});


test('Classic keeps seek, transport and actions outside its artwork scroller at every phone height',async()=>{
 for(const [width,height]of [[320,568],[390,844],[412,892]]){
  const f=await fixture(width,height);try{
   await f.press('player-expand');f.calls.length=0;
   const scroll=f.renderer.root.findByType('ScrollView');
   assert.equal(scroll.findAllByType('SeekBar').length,0);
   assert.ok(!scroll.findAllByType('Pressable').some(n=>['player-play-pause','player-capture','player-next-episode','player-previous-episode'].includes(n.props.testID)));
   const fixed=f.renderer.root.findAllByType('View').find(n=>n.props.testID==='player-classic-controls');
   assert.ok(fixed.findByType('SeekBar'));
   for(const id of ['player-play-pause','player-capture','player-next-episode','player-previous-episode'])assert.ok(fixed.findAllByType('Pressable').some(n=>n.props.testID===id));
   const body=f.renderer.root.findAllByType('View').find(n=>n.props.testID==='player-body-standard');
   assert.equal(body.props.style.flexDirection,height<700?'row':'column');
   assert.equal(f.renderer.root.findAllByType('View').filter(n=>n.props.testID==='player-classic-visualizer').length,0);
   assert.deepEqual(f.calls,[]);
  }finally{await f.close();}
 }
});


test('episode navigation pairs sit left of the unchanged seek controls in every portrait layout',async()=>{
 for(const layout of ['standard','rightThumb','leftThumb'])for(const [width,height]of [[320,568],[390,844],[412,892]]){
  const f=await fixture(width,height,layout);try{
   await f.press('player-expand');f.calls.length=0;
   const expected=height<700?44:52;
   for(const [pair,ids]of [['player-previous-pair',['player-previous-episode','player-rewind']],['player-next-pair',['player-next-episode','player-forward']]]){
    const row=f.renderer.root.findAllByType('View').find(n=>n.props.testID===pair);
    assert.equal(row.props.style.flexDirection,'row');
    assert.deepEqual(row.findAllByType('Pressable').map(n=>n.props.testID),ids);
   }
   for(const id of ['player-rewind','player-forward']){
    const button=f.get(id),style=flatten(button.props.style({pressed:false}));
    assert.equal(style.width,expected);assert.equal(style.height,expected);assert.equal(style.borderRadius,18);
    assert.ok(button.findAllByType('Gradient').some(n=>n.props.colors===f.themes.themes.midnight.metal.subtleFace));
   }
   assert.equal(f.get('player-rewind').props.accessibilityLabel,'Rewind 11 seconds');
   assert.equal(f.get('player-forward').props.accessibilityLabel,'Forward 47 seconds');
   assert.equal(f.get('player-next'),undefined);
   await f.press('player-previous-episode');await f.press('player-rewind');await f.press('player-next-episode');await f.press('player-forward');
   assert.deepEqual(f.calls,[['previous-episode'],['back',11],['next',{autoplay:true}],['forward',47]]);
  }finally{await f.close();}
 }
});

test('paired episode buttons never appear for compact, pin or audiobook playback',async()=>{
 const f=await fixture(390,844,'rightThumb');try{
  assert.equal(f.get('player-previous-episode'),undefined);assert.equal(f.get('player-next-episode'),undefined);
  await f.press('player-expand');
  for(const state of [{pin:{id:'clip',title:'Clip'}},{pin:null,episode:{...episode,mediaKind:'audiobook'}}]){
   await f.update(state);f.calls.length=0;
   assert.equal(f.get('player-previous-episode'),undefined);assert.equal(f.get('player-next-episode'),undefined);
   assert.ok(f.get('player-next'));
   await f.press('player-rewind');await f.press('player-forward');await f.press('player-next');
   assert.deepEqual(f.calls,[['back',11],['forward',47],['next',{autoplay:true}]]);
  }
 }finally{await f.close();}
});
