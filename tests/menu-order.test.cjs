const { test } = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { create, act } = require("react-test-renderer");
const load = require("./load-typescript.cjs");
global.IS_REACT_ACT_ENVIRONMENT = true;
const clone = value => JSON.parse(JSON.stringify(value));
const flush = () => new Promise(setImmediate);

test("manual orders reconcile additions/removals without changing input data", () => {
 const {applyListOrder,moveListItem}=load("src/lib/listOrder.ts");
 const source=Object.freeze([{id:"new"},{id:"a"},{id:"b"}]);
 assert.deepEqual(applyListOrder(source,["missing","b","a","b"],x=>x.id).map(x=>x.id),["b","a","new"]);
 assert.deepEqual(moveListItem(source,0,2).map(x=>x.id),["a","b","new"]);
 assert.deepEqual(source.map(x=>x.id),["new","a","b"]);
});
test("order and grouping preferences persist independently and rapid writes retain sibling values", async () => {
 const data={};const storage={readJson:async(key,f)=>clone(data[key]??f),writeJson:async(key,v)=>{await flush();data[key]=clone(v);}};
 const api=load("src/state/listPreferences.ts",{"../lib/listOrder":load("src/lib/listOrder.ts"),"../lib/storage":storage});
 await Promise.all([api.updateListPreferences("downloads",{order:["b","a"],sort:"manual"}),api.updateListPreferences("downloads",{grouping:"podcast"}),api.updateListPreferences("library",{order:["p2","p1"]})]);
 assert.deepEqual(data["podstacker.list.downloads.v1"].order,["b","a"]);
 assert.equal(data["podstacker.list.downloads.v1"].grouping,"podcast");
 assert.deepEqual(data["podstacker.list.library.v1"].order,["p2","p1"]);
 const reloaded=load("src/state/listPreferences.ts",{"../lib/listOrder":load("src/lib/listOrder.ts"),"../lib/storage":storage});
 assert.equal((await reloaded.getListPreferences("downloads")).sort,"manual");
});
test("auto-delete defaults off for old settings and setting writes preserve existing options", async () => {
 let data={skipForwardSeconds:47,defaultDirectory:"podcastindex"};const calls=[];
 const api=load("src/state/settings.ts",{"../lib/storage":{KEYS:{SETTINGS:"settings"},readJson:async()=>clone(data),writeJson:async(_key,v)=>{data=clone(v);}}});
 assert.equal((await api.getSettings()).autoDeleteListenedDownloads,false);
 api.subscribeSettings(s=>calls.push(s.autoDeleteListenedDownloads));
 await Promise.all([api.setAutoDeleteListenedDownloads(true),api.setSkipIntervals(40,10)]);
 assert.equal(data.autoDeleteListenedDownloads,true);assert.equal(data.defaultDirectory,"podcastindex");
 assert.equal(data.skipForwardSeconds,40);assert.equal(data.skipBackwardSeconds,10);assert.equal(calls[0],true);
});
function libraryFixture(feed) {
 const data={library:{p:{id:"p",title:"Show",feedUrl:"feed",source:"apple",addedAt:1}},episodes:{p:[{id:"e"}]},pins:{p:[{id:"pin",title:"Keep"}]},downloads:{e:{status:"done"}},PIN_PLAYBACK:{pin:4}};
 const writes=[],retained=[];
 const api=load("src/state/library.ts",{
 "./pinStore":{},
 "../lib/storage":{KEYS:{LIBRARY:"library",EPISODES:"episodes",PINS:"pins"},readJson:async(key,f)=>clone(data[key]??f),writeJson:async(key,v)=>{writes.push(key);data[key]=clone(v);}},
 "../lib/rss":{fetchEpisodesFromFeed:feed??(async()=>[])},
 "./downloads":{enqueueDownload:async()=>{throw Error("No downloads expected");},retainDownloadMetadata:async map=>{retained.push(clone(map));}},
 });
 return {api,data,writes,retained};
}
test("Delete library removes subscriptions/episode cache but preserves downloads and every pin key", async () => {
 const f=libraryFixture();let notifications=0;f.api.subscribeLibrary(()=>notifications++);
 await f.api.clearLibrary();
 assert.deepEqual(f.data.library,{});assert.deepEqual(f.data.episodes,{});
 assert.equal(f.data.downloads.e.status,"done");assert.equal(f.data.pins.p[0].title,"Keep");assert.equal(f.data.PIN_PLAYBACK.pin,4);
 assert.deepEqual(f.writes,["library","episodes"]);assert.equal(f.retained[0].p.title,"Show");assert.equal(notifications,1);
});
test("an older feed refresh cannot resurrect a deleted library", async () => {
 let finish;const f=libraryFixture(()=>new Promise(resolve=>{finish=resolve;}));
 const refresh=f.api.refreshSinglePodcast("p");await flush();await f.api.clearLibrary();
 finish([{id:"fresh",podcastId:"p",audioUrl:"url"}]);await refresh;
 assert.deepEqual(f.data.library,{});assert.deepEqual(f.data.episodes,{});
});
test("library holding starts drag without navigation and saved order survives rerender", async () => {
 const calls=[],saved={};
 const pods=[{id:"one",title:"One",publisher:"A",artworkUrl:"one"},{id:"two",title:"Two",publisher:"B",artworkUrl:"two"}];
 const order=load("src/lib/listOrder.ts");
 const preferences=load("src/state/listPreferences.ts",{"../lib/listOrder":order,"../lib/storage":{readJson:async(_k,f)=>saved.value??f,writeJson:async(_k,v)=>{saved.value=v;}}});
 const Screen=load("app/(tabs)/library.tsx",{
 "react-native":{View:"View",Text:"Text",Image:"Image",Pressable:"Pressable",Animated:{Text:"AnimatedText",Value:class{setValue(){}interpolate(){return 0;}},loop:()=>({start(){}}),timing:()=>({})}},
 "expo-router":{useRouter:()=>({push:()=>calls.push("navigate")})},
 "../../src/theme/ThemeProvider":{useTheme:()=>({})},
 "../../src/state/library":{useLibrary:()=>({podcasts:pods,refreshing:false,newEpisodes:{},refreshLibrary(){},clearNewForPodcast(){},reloadLibrary(){},removePodcast(){}}),refreshSinglePodcast:async()=>0},
 "../../src/state/listPreferences":preferences,"../../src/lib/listOrder":order,
 "../../src/components/Metal":{MetalSurface:p=>React.createElement("Surface",p,p.children),MetalButton:p=>React.createElement("Pressable",p,React.createElement("Text",null,p.label))},
 "react-native-draggable-flatlist":{default:p=>React.createElement("List",p,p.data.map(item=>React.createElement("Row",{key:item.id},p.renderItem({item,drag:()=>calls.push("drag"),isActive:false}))))},
 "react-native-gesture-handler":{GestureHandlerRootView:"View"},"react-native-gesture-handler/Swipeable":{default:p=>React.createElement("Swipe",null,p.children)},
 }).default;
 let renderer;try{
 await act(async()=>{renderer=create(React.createElement(Screen));await flush();});
 const first=renderer.root.findAllByType("Pressable").find(n=>typeof n.props.onLongPress==="function");
 await act(async()=>first.props.onLongPress());assert.deepEqual(calls,["drag"]);
 const list=renderer.root.findByType("List");
 await act(async()=>{list.props.onDragEnd({data:[...list.props.data].reverse(),from:0,to:1});await flush();});
 assert.deepEqual(renderer.root.findByType("List").props.data.map(x=>x.id),["two","one"]);
 assert.deepEqual(saved.value.order,["two","one"]);assert.ok(!calls.includes("navigate"));
 }finally{if(renderer)await act(async()=>renderer.unmount());}
});
test("the pull-down chevron is closed by default and ignores sideways gestures", async () => {
 let pan,value=false;
 const C=load("src/components/PullDownControls.tsx",{
 "react-native":{View:"View",Pressable:"Pressable",LayoutAnimation:{configureNext(){},Presets:{easeInEaseOut:{}}},PanResponder:{create:config=>{pan=config;return{panHandlers:{}};}}},
 "../theme/ThemeProvider":{useTheme:()=>({})},"@expo/vector-icons":{Ionicons:"Icon"},
 }).default;
 let r;try{
 await act(async()=>{r=create(React.createElement(C,{open:false,onChange:v=>{value=v;}},React.createElement("Controls")));});
 assert.equal(r.root.findAllByType("Controls").length,0);
 assert.equal(pan.onMoveShouldSetPanResponderCapture(null,{dx:80,dy:10}),false);
 pan.onPanResponderRelease(null,{dx:0,dy:50});assert.equal(value,true);
 await act(async()=>r.update(React.createElement(C,{open:true,onChange:v=>{value=v;}},React.createElement("Controls"))));
 assert.equal(r.root.findAllByType("Controls").length,1);
 pan.onPanResponderRelease(null,{dx:0,dy:-50});assert.equal(value,false);
 }finally{if(r)await act(async()=>r.unmount());}
});

test("hamburger menu delegates bulk deletion to the protected dialog and keeps auto-delete opt-in", async () => {
 const calls=[],prompts=[];let listener;
 const Menu=load("src/components/AppMenu.tsx",{
 "react-native":{View:"View",Text:"Text",Pressable:"Pressable",ScrollView:"ScrollView",Modal:"Modal",Switch:"Switch",useWindowDimensions:()=>({height:844}),Alert:{alert:(title,message,buttons)=>prompts.push({title,message,buttons})}},
 "react-native-safe-area-context":{useSafeAreaInsets:()=>({top:24,bottom:24})},
 "@expo/vector-icons":{Ionicons:"Icon"},
 "../theme/ThemeProvider":{useTheme:()=>({})},
 "expo-router":{useRouter:()=>({push:route=>calls.push(["route",route])})},
 "./EpisodeDeletionDialog":{useEpisodeDeletion:()=>({requestDeleteEpisodes:async ids=>calls.push(["request-delete",ids])})},
 "../state/player":{usePlayer:()=>({releaseDownloadedSources:async ids=>calls.push(["release",ids])})},
 "../state/downloads":{getAllDownloads:()=>({e:{episodeId:"e"}}),clearAllDownloads:async before=>{calls.push("clear-start");await before();calls.push("files-deleted");}},
 "../state/library":{clearLibrary:async()=>{calls.push("library-cleared");}},
 "../state/settings":{getSettings:async()=>({autoDeleteListenedDownloads:false}),subscribeSettings:fn=>{listener=fn;return()=>{};},setAutoDeleteListenedDownloads:async value=>{calls.push(["setting",value]);listener({autoDeleteListenedDownloads:value});}},
 "./Metal":{MetalSurface:p=>React.createElement("Surface",p,p.children)},
 }).default;
 let r;try{
 await act(async()=>{r=create(React.createElement(Menu,{visible:true,onClose:()=>calls.push("close"),onThemes:()=>calls.push("themes"),onPlayerCustomization:()=>calls.push("customization")}));await flush();});
 const button=id=>r.root.findAllByType("Pressable").find(n=>n.props.testID===id);
 assert.equal(r.root.findAllByType("Switch").find(n=>n.props.testID==="menu-auto-delete").props.value,false);
 await act(async()=>{r.root.findAllByType("Switch").find(n=>n.props.testID==="menu-auto-delete").props.onValueChange(true);await flush();});
 assert.equal(r.root.findAllByType("Switch").find(n=>n.props.testID==="menu-auto-delete").props.value,true);
 await act(async()=>button("menu-delete-downloads").props.onPress());
 assert.ok(!calls.includes("files-deleted"));
 assert.deepEqual(calls.filter(c=>Array.isArray(c)&&c[0]==="request-delete"),[["request-delete",["e"]]]);
 assert.ok(!calls.includes("clear-start"));
 assert.ok(!calls.some(c=>Array.isArray(c)&&c[0]==="release"));
 assert.equal(button("menu-delete-library"),undefined);
 assert.ok(!calls.includes("library-cleared"));
 assert.equal(prompts.length,0);
 await act(async()=>button("menu-pin-archive").props.onPress());assert.deepEqual(calls.at(-1),["route","/pin-archive"]);
 await act(async()=>button("menu-pin-storage").props.onPress());assert.deepEqual(calls.at(-1),["route","/pin-storage"]);
 await act(async()=>button("menu-player-customization").props.onPress());assert.equal(calls.at(-1),"customization");
 await act(async()=>button("menu-themes").props.onPress());assert.equal(calls.at(-1),"themes");
 }finally{if(r)await act(async()=>r.unmount());}
});
