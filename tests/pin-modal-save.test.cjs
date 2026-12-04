const {test}=require("node:test"),assert=require("node:assert/strict"),React=require("react"),{create,act}=require("react-test-renderer"),load=require("./load-typescript.cjs");
global.IS_REACT_ACT_ENVIRONMENT=true;
const flush=()=>new Promise(setImmediate);
function fixture(save){const calls=[],alerts=[],pending={episode:{title:"Episode"},podcast:{title:"Podcast"},startSeconds:10,endSeconds:20};
 const Screen=load("src/components/PinModal.tsx",{
  "react-native":{View:"View",Text:"Text",Modal:"Modal",Pressable:"Pressable",TextInput:"TextInput",ScrollView:"ScrollView",Alert:{alert:(...args)=>alerts.push(args)}},
  "../theme/ThemeProvider":{useTheme:()=>({})},"../state/pins":{usePins:()=>({pendingPin:pending,savePendingPin:async value=>{calls.push(["save",value]);return save(value);},dismissPending:()=>calls.push("discard")})},
  "./Metal":{MetalSurface:p=>React.createElement("Surface",p,p.children),MetalButton:p=>React.createElement("Pressable",p,React.createElement("Text",null,p.label))},
 }).default;
 return{Screen,calls,alerts,onClose:()=>calls.push("close")};
}
test("Pin capture dialog waits for durable saving, prevents repeated presses and does not discard mid-save",async()=>{
 let finish;const f=fixture(()=>new Promise(resolve=>{finish=resolve;}));let renderer;
 try{await act(async()=>{renderer=create(React.createElement(f.Screen,{visible:true,onClose:f.onClose}));await flush();});
 const button=label=>renderer.root.findAllByType("Pressable").find(node=>node.props.label===label);
 let first,second;await act(async()=>{first=button("Save").props.onPress();second=button("Save").props.onPress();});
 assert.equal(f.calls.length,1);assert.equal(f.calls[0][0],"save");assert.equal(button("Saving…").props.disabled,true);
 await act(async()=>renderer.root.findByType("Modal").props.onRequestClose());assert.equal(f.calls.length,1);
 finish();await act(async()=>{await first;await second;});assert.equal(f.calls.filter(x=>x==="close").length,1);assert.deepEqual(f.alerts,[]);
 }finally{if(renderer)await act(async()=>renderer.unmount());}
});
test("failed Pin save leaves title and notes visible and permits retry",async()=>{
 let fail=true;const f=fixture(async()=>{if(fail)throw Error("Disk full");});let renderer;
 try{await act(async()=>{renderer=create(React.createElement(f.Screen,{visible:true,onClose:f.onClose}));await flush();});
 const input=label=>renderer.root.findAllByType("TextInput").find(node=>node.props.accessibilityLabel===label);
 await act(async()=>{input("Moment name").props.onChangeText("Keep title");input("Pin notes").props.onChangeText("Keep note");});
 const button=()=>renderer.root.findAllByType("Pressable").find(node=>node.props.label==="Save");
 await act(async()=>button().props.onPress());assert.equal(f.alerts[0][0],"Pin was not saved");assert.ok(!f.calls.includes("close"));assert.equal(input("Moment name").props.value,"Keep title");assert.equal(input("Pin notes").props.value,"Keep note");
 fail=false;await act(async()=>button().props.onPress());assert.ok(f.calls.includes("close"));assert.equal(f.calls.filter(Array.isArray).length,2);
 }finally{if(renderer)await act(async()=>renderer.unmount());}
});
