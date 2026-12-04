const {test}=require('node:test'),assert=require('node:assert/strict'),React=require('react'),{create,act}=require('react-test-renderer'),load=require('./load-typescript.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;
test('customization keeps artwork and layout controls without simulated graphics settings',async()=>{
 const calls=[],theme={textPrimary:'#fff',textSecondary:'#abc',textTertiary:'#789',appBackground:'#012',surfaceVariant:'#123',divider:'#345',brandPrimary:'#2ab',isDark:true};
 const p={portraitLayout:'rightThumb',portraitArtworkSize:'large',portraitVisualizer:'waveform',portraitAnimations:true,landscapeEnabled:true,landscapeLayout:'grandTouring',landscapeArtworkSize:'large',landscapeVisualizer:'waveform',landscapeAnimations:true,landscapePinMarkers:true};
 const Screen=load('app/player-customization.tsx',{
  'react-native':{View:'View',Text:'Text',Pressable:'Pressable',Switch:'Switch',ScrollView:'ScrollView',Alert:{alert:()=>calls.push('alert')}},
  'expo-router':{useRouter:()=>({back:()=>calls.push('back')})},'@expo/vector-icons':{Ionicons:'Icon'},
  '../src/components/Metal':{MetalSurface:props=>React.createElement('Surface',props,props.children),MetalButton:props=>React.createElement('Pressable',props)},
  '../src/theme/ThemeProvider':{useTheme:()=>theme},
  '../src/state/playerCustomization':{usePlayerCustomization:()=>p,updatePlayerCustomization:async patch=>calls.push(patch),resetPlayerCustomization:async section=>calls.push(['reset',section])},
 }).default;
 let renderer;try{await act(async()=>{renderer=create(React.createElement(Screen));});
  const button=id=>renderer.root.findAllByType('Pressable').find(n=>n.props.testID===id);
  const labels=renderer.root.findAllByType('Text').map(n=>n.children.join(' ')).join(' ');assert.doesNotMatch(labels,/Waveform|Equalizer|Audio graphics|AUDIO GRAPHICS|Animate visual effects|About the graphics/);assert.match(labels,/app theme/);
  assert.equal(renderer.root.findAllByType('Switch').length,2);
  assert.ok(!renderer.root.findAllByType('Pressable').some(n=>/effect|animations/.test(String(n.props.testID))));
  for(const [id,patch]of [['customize-portrait-leftThumb',{portraitLayout:'leftThumb'}],['customize-portrait-standard',{portraitLayout:'standard'}],['customize-landscape-road',{landscapeLayout:'road'}],['customize-landscape-pinCommand',{landscapeLayout:'pinCommand'}],['portrait-artwork-small',{portraitArtworkSize:'small'}]]){
   await act(async()=>button(id).props.onPress());assert.deepEqual(calls.at(-1),patch);
  }
  const enabled=renderer.root.findAllByType('Switch').find(n=>n.props.testID==='landscape-enabled');await act(async()=>enabled.props.onValueChange(false));assert.deepEqual(calls.at(-1),{landscapeEnabled:false});
  await act(async()=>button('reset-portrait').props.onPress());assert.deepEqual(calls.at(-1),['reset','portrait']);
  await act(async()=>button('reset-landscape').props.onPress());assert.deepEqual(calls.at(-1),['reset','landscape']);
  await act(async()=>button('reset-player-customization').props.onPress());assert.deepEqual(calls.at(-1),['reset','all']);
  await act(async()=>button('customization-back').props.onPress());assert.equal(calls.at(-1),'back');assert.ok(!calls.includes('alert'));
 }finally{if(renderer)await act(async()=>renderer.unmount());}
});
