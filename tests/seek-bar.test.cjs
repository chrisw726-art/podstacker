const {test}=require("node:test"),assert=require("node:assert/strict"),React=require("react"),{create,act}=require("react-test-renderer"),load=require("./load-typescript.cjs");
global.IS_REACT_ACT_ENVIRONMENT=true;
const flush=()=>new Promise(setImmediate);
const math=load("src/lib/seekGestures.ts");
async function fixture(patch={}) {
 const seeks=[],previews=[],interactions=[];let pan;
 let props={identity:"episode:one",position:25,duration:100,onSeek:async value=>{seeks.push(value);},onPreview:value=>previews.push(value),onInteractionChange:value=>interactions.push(value),...patch};
 const Component=load("src/components/SeekBar.tsx",{
  "react-native":{View:"View",Pressable:"Pressable",PanResponder:{create:value=>{pan=value;return{panHandlers:{}};}}},
  "expo-linear-gradient":{LinearGradient:"Gradient"},
  "../theme/ThemeProvider":{useTheme:()=>({brandPrimary:"#009688",brandSecondary:"#52c8cb",appBackground:"#101010",divider:"#555555",textPrimary:"#eeeeee"})},
  "../lib/seekGestures":math,
 }).default;
 let renderer;await act(async()=>{renderer=create(React.createElement(Component,props));});
 const get=id=>renderer.root.findAll(node=>node.props.testID===id&&typeof node.type==="string")[0];
 await act(async()=>get("player-seek-bar").props.onLayout({nativeEvent:{layout:{width:200}}}));
 return {renderer,seeks,previews,interactions,get,pan:()=>pan,
  async touch(x=40,y=100){await act(async()=>get("player-seek-bar").props.onTouchStart({nativeEvent:{locationX:x,pageY:y}}));},
  async update(next){props={...props,...next};await act(async()=>renderer.update(React.createElement(Component,props)));},
  async close(){await act(async()=>renderer.unmount());}};
}
test("seek gestures claim deliberate horizontal movement while refusing scroll, taps, multi-touch and invalid coordinates",()=>{
 assert.equal(math.shouldClaimSeekDrag({dx:10,dy:2,numberActiveTouches:1}),true);
 for(const g of [{dx:2,dy:0},{dx:10,dy:20},{dx:20,dy:0,numberActiveTouches:2},{dx:NaN,dy:0}])assert.equal(math.shouldClaimSeekDrag(g),false);
 assert.equal(math.seekPositionForX(-10,200,100),0);assert.equal(math.seekPositionForX(400,200,100),100);
 for(const [w,d]of[[0,100],[200,0],[200,NaN],[Infinity,100]])assert.equal(math.seekPositionForX(20,w,d),null);
});
test("horizontal drag shows target preview and commits one bounded seek only on release",async()=>{
 const f=await fixture();try{
  await f.touch(40);assert.equal(f.pan().onStartShouldSetPanResponder(),false);
  assert.equal(f.pan().onMoveShouldSetPanResponder({}, {dx:10,dy:1,numberActiveTouches:1}),true);
  await act(async()=>f.pan().onPanResponderGrant({}, {dx:10,dy:1}));
  await act(async()=>f.pan().onPanResponderMove({}, {dx:60,dy:2,numberActiveTouches:1}));
  assert.deepEqual(f.seeks,[]);assert.equal(f.previews.at(-1),50);assert.equal(f.get("player-progress").props.accessibilityValue.now,50);
  await f.update({position:90});assert.equal(f.get("player-progress").props.accessibilityValue.now,50);
  await act(async()=>{f.pan().onPanResponderRelease({}, {dx:300,dy:0,numberActiveTouches:0});await flush();});
  assert.deepEqual(f.seeks,[100]);assert.equal(f.interactions.at(-1),false);
  await act(async()=>{f.get("player-seek-touch").props.onPress({nativeEvent:{locationX:200,pageY:100}});await flush();});
  assert.deepEqual(f.seeks,[100]);
 }finally{await f.close();}
});
test("tap seeks accurately, vertical scrolling does not, and accessibility adjustments clamp safely",async()=>{
 const f=await fixture();try{
  await f.touch(50);
  await act(async()=>{f.get("player-seek-touch").props.onPress({nativeEvent:{locationX:50,pageY:100}});await flush();});
  assert.deepEqual(f.seeks,[25]);
  await f.touch(20);assert.equal(f.pan().onMoveShouldSetPanResponder({}, {dx:1,dy:30,numberActiveTouches:1}),false);
  await act(async()=>{f.get("player-seek-touch").props.onPress({nativeEvent:{locationX:20,pageY:130}});await flush();});
  assert.deepEqual(f.seeks,[25]);
  await f.update({position:95});
  await act(async()=>{f.get("player-seek-touch").props.onAccessibilityAction({nativeEvent:{actionName:"increment"}});await flush();});
  await f.update({position:5});
  await act(async()=>{f.get("player-seek-touch").props.onAccessibilityAction({nativeEvent:{actionName:"decrement"}});await flush();});
  assert.deepEqual(f.seeks,[25,100,0]);
 }finally{await f.close();}
});
test("source changes, cancellation, multi-touch and geometry changes cancel preview without seeking",async()=>{
 for(const action of ["source","terminate","multi","layout"]) {
  const f=await fixture();try{
   await f.touch(30);await act(async()=>f.pan().onPanResponderGrant({}, {dx:20,dy:0}));
   if(action==="source")await f.update({identity:"episode:two",duration:400});
   if(action==="terminate")await act(async()=>f.pan().onPanResponderTerminate());
   if(action==="multi")await act(async()=>f.pan().onPanResponderMove({}, {dx:50,dy:0,numberActiveTouches:2}));
   if(action==="layout")await act(async()=>f.get("player-seek-bar").props.onLayout({nativeEvent:{layout:{width:300}}}));
   await act(async()=>{f.pan().onPanResponderRelease({}, {dx:100,dy:0,numberActiveTouches:0});await flush();});
   assert.deepEqual(f.seeks,[],action);assert.equal(f.previews.at(-1),null);assert.equal(f.interactions.at(-1),false);
  }finally{await f.close();}
 }
});
test("unknown or zero durations disable seeking without NaN progress or accidental playback calls",async()=>{
 for(const duration of [0,NaN,Infinity]) {
  const f=await fixture({duration});try{
   assert.equal(f.get("player-seek-touch").props.disabled,true);assert.equal(f.get("player-progress").props.accessibilityValue.now,0);
   assert.equal(f.pan().onMoveShouldSetPanResponder({}, {dx:80,dy:0,numberActiveTouches:1}),false);
   await f.touch(50);
   await act(async()=>{f.get("player-seek-touch").props.onAccessibilityAction({nativeEvent:{actionName:"increment"}});await flush();});
   assert.deepEqual(f.seeks,[]);
  }finally{await f.close();}
 }
});

test("duration becoming unknown cancels a drag, while a shorter known duration clamps the released target",async()=>{
 for(const duration of [0,40]){
  const f=await fixture();try{
   await f.touch(40);await act(async()=>f.pan().onPanResponderGrant({}, {dx:100,dy:0}));
   await f.update({duration});
   await act(async()=>{f.pan().onPanResponderRelease({}, {dx:300,dy:0,numberActiveTouches:0});await flush();});
   assert.deepEqual(f.seeks,duration===0?[]:[40]);
  }finally{await f.close();}
 }
});
