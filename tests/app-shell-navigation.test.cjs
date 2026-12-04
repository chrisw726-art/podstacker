const {test}=require("node:test"),assert=require("node:assert/strict"),React=require("react"),{create,act}=require("react-test-renderer"),load=require("./load-typescript.cjs");
const { StackRouter, StackActions } = require("@react-navigation/routers");
global.IS_REACT_ACT_ENVIRONMENT=true;
async function fixture(initial="/library",width=360,onNavigate){
 let pathname=initial,renderer;const navigations=[],animations=[];
 const allocations={values:0,interpolations:0};
 const recordNavigation=(route,method)=>{navigations.push(route);onNavigate?.(route,method);};
 class Value {constructor(value){this.value=value;allocations.values++;}setValue(value){this.value=value;}interpolate(config){allocations.interpolations++;return {value:this.value,...config};}}
 const Shell=load("src/components/AppShell.tsx",{
 "expo-router":{usePathname:()=>pathname,useRouter:()=>({push:route=>recordNavigation(route,"push"),dismissTo:route=>recordNavigation(route,"dismissTo")})},
 "react-native":{View:"View",Text:"Text",Image:"Image",Pressable:"Pressable",ScrollView:"ScrollView",StatusBar:"StatusBar",StyleSheet:{create:v=>v},useWindowDimensions:()=>({width,height:780}),Animated:{Value,View:"AnimatedView",timing:(value,options)=>({start(){value.setValue(options.toValue);animations.push(options);},stop(){}})}},
 "../theme/ThemeProvider":{useTheme:()=>({isDark:true,brandPrimary:"#20b9aa",textSecondary:"#fff",surface:"#123",surfaceVariant:"#234",divider:"#456"})},
 "../theme/themes":{getMetalPalette:()=>({panel:["#123","#234"]})},
 "../state/pins":{usePins:()=>({pendingPin:null,captureState:{status:"idle"}})},
 "@expo/vector-icons":{Ionicons:"Icon",FontAwesome:"Thumbtack"},"expo-linear-gradient":{LinearGradient:"Gradient"},
 "react-native-safe-area-context":{useSafeAreaInsets:()=>({top:24,bottom:26,left:0,right:0})},
 "./player/PlayerHost":{default:()=>React.createElement("SharedPlayerHost")},
 "./PinModal":{default:()=>null},"./AppMenu":{default:()=>null},
 "../../assets/branding/logo_horizontal_3x.png":{uri:"original-logo"},
 }).AppShell;
 await act(async()=>{renderer=create(React.createElement(Shell,null,React.createElement("Content")));});
 return {renderer,navigations,animations,allocations,async route(next){pathname=next;await act(async()=>renderer.update(React.createElement(Shell,null,React.createElement("Content"))));},async close(){await act(async()=>renderer.unmount());}};
}
test("main navigation opens all five screens, highlights the active route, and keeps the logo and menu in the header",async()=>{
 for(const width of [320,360,412]) {
  const f=await fixture("/library",width);
  try {
   const mainTabs=()=>f.renderer.root.findAllByType("Pressable").filter(n=>String(n.props.testID).startsWith("main-nav-"));
   const main=mainTabs();
   assert.deepEqual(main.map(n=>n.props.accessibilityLabel),["Library","Search","Downloads","Pins","Audiobooks"]);
   const nav=f.renderer.root.findAllByType("View").find(n=>n.props.testID==="app-top-navigation"),content=f.renderer.root.findAllByType("View").find(n=>n.props.testID==="app-content"),shell=f.renderer.root.findAllByType("View").find(n=>n.props.testID==="app-shell");
   assert.equal(nav.parent,content.parent);assert.ok(nav.parent.children.indexOf(nav)<nav.parent.children.indexOf(content));
   assert.equal(f.renderer.root.findAllByType("SharedPlayerHost").length,1);
   assert.equal(nav.props.style.width,"100%");assert.equal(content.props.style.width,"100%");assert.equal(shell.props.style.paddingBottom,26);
   assert.equal(f.renderer.root.findAllByType("View").some(n=>n.props.testID==="app-bottom-navigation"),false);
   const scroll=f.renderer.root.findByType("ScrollView");assert.equal(scroll.props.horizontal,true);assert.equal(scroll.props.style.height,52);assert.equal(scroll.props.style.flexGrow,0);
   assert.equal(scroll.props.contentContainerStyle.flexDirection,"row");
   assert.ok(main.every(n=>n.props.style[0].minWidth>=68&&n.props.style[0].flexShrink===0));
   const logo=f.renderer.root.findAllByType("Image").find(n=>n.props.testID==="header-original-logo");
   assert.equal(logo.props.source.uri,"original-logo");assert.equal(logo.props.resizeMode,"contain");
   const text=f.renderer.root.findAllByType("Text").map(n=>n.children.join(""));assert.ok(!text.some(t=>t.includes("byWojo")));
   const header=logo.parent.parent.parent;
   assert.deepEqual(header.findAllByType("Pressable").map(n=>n.props.accessibilityLabel),["Open menu"]);

   const routes=["/library","/search","/downloads","/pins","/audiobooks"];
   await f.route("/settings");
   for (const [index, route] of routes.entries()) {
    const tab=mainTabs()[index];
    assert.equal(tab.props.disabled,false);
    await act(async()=>tab.props.onPress());
    await f.route(route);
    assert.deepEqual(mainTabs().map(n=>n.props.accessibilityState.selected),routes.map(r=>r===route));
   }
   assert.deepEqual(f.navigations,routes);
   await f.route("/podcast/apple:123");
   assert.ok(mainTabs().every(n=>!n.props.accessibilityState.selected));
   assert.equal(mainTabs()[0].props.disabled,false);
   await act(async()=>mainTabs()[0].props.onPress());
   assert.equal(f.navigations.at(-1),"/library");
   assert.equal(mainTabs()[3].findByType("Thumbtack").props.name,"thumb-tack");
   await f.route("/stacks");
   assert.deepEqual(mainTabs().filter(n=>n.props.accessibilityState.selected).map(n=>n.props.accessibilityLabel),["Pins"]);
  }finally{await f.close();}
 }
});
test("Audiobooks secondary navigation unfolds below the top main row and collapses on other main routes",async()=>{
 const f=await fixture("/library",320);
 try {
  const secondary=()=>f.renderer.root.findAllByType("AnimatedView").find(n=>n.props.testID==="audiobook-secondary-navigation");
  assert.equal(secondary().props.pointerEvents,"none");
  await f.route("/audiobooks");assert.equal(secondary().props.pointerEvents,"auto");
  assert.equal(f.animations.at(-1).toValue,1);assert.equal(f.animations.at(-1).useNativeDriver,false);
  assert.deepEqual(secondary().props.style.height.outputRange,[0,48]);assert.equal(secondary().props.style.width,"100%");
  const buttons=f.renderer.root.findAllByType("Pressable").filter(n=>String(n.props.testID).startsWith("audiobook-nav-"));
  assert.deepEqual(buttons.map(n=>n.props.accessibilityLabel),["Audiobooks Search","Audiobooks Categories","Audiobooks Downloads"]);
  for(const button of buttons)await act(async()=>button.props.onPress());
  assert.deepEqual(f.navigations,["/audiobooks","/audiobooks/categories","/audiobooks/downloads"]);
  await f.route("/audiobooks/categories");assert.equal(secondary().props.pointerEvents,"auto");
  await f.route("/pins");assert.equal(secondary().props.pointerEvents,"none");assert.equal(f.animations.at(-1).toValue,0);
  assert.equal(f.renderer.root.findAllByType("Pressable").filter(n=>String(n.props.testID).startsWith("main-nav-")).length,5);
  await f.route("/audiobooks");assert.equal(f.animations.at(-1).toValue,1);
 }finally{await f.close();}
});
test("repeated main and audiobook tab switches keep one route and reuse the animation graph", async () => {
 const routes = ["library", "downloads", "search", "pins", "audiobooks", "audiobooks/categories", "audiobooks/downloads"];
 const options = { routeNames: routes, routeParamList: {}, routeGetIdList: {} };
 const nativeRouter = StackRouter({ initialRouteName: "library" });
 let state = nativeRouter.getInitialState(options);
 const f = await fixture("/library", 360, (path, method) => {
  const action = method === "dismissTo" ? StackActions.popTo(path.slice(1)) : StackActions.push(path.slice(1));
  state = nativeRouter.getStateForAction(state, action, options);
  assert.ok(state, "Expected the installed native router to handle " + path);
 });
 const sequence = [
  "main-nav-downloads", "main-nav-search", "main-nav-pins", "main-nav-audiobooks",
  "audiobook-nav-categories", "audiobook-nav-downloads", "audiobook-nav-search", "main-nav-library",
 ];
 try {
  assert.deepEqual(f.allocations, { values: 1, interpolations: 2 });
  for (let round = 0; round < 40; round++) {
   for (const id of sequence) {
    const button = f.renderer.root.findAllByType("Pressable").find(node => node.props.testID === id);
    assert.ok(button, "Missing navigation button " + id);
    await act(async () => button.props.onPress());
    assert.equal(state.routes.length, 1, "Tab switching must release the outgoing screen");
    await f.route("/" + state.routes[state.index].name);
   }
  }
  assert.equal(f.navigations.length, 320);
  assert.equal(state.routes[state.index].name, "library");
  assert.deepEqual(f.allocations, { values: 1, interpolations: 2 });
 } finally {
  await f.close();
 }
});

test("native audiobook stack has an explicit full-width bounded flex viewport",async()=>{
 const Layout=load("app/(tabs)/audiobooks/_layout.tsx",{"expo-router":{Stack:"Stack"},"react-native":{View:"View"}}).default;
 let renderer;try{
  await act(async()=>{renderer=create(React.createElement(Layout));});
  const stack=renderer.root.findByType("Stack");
  assert.equal(stack.parent.props.style.width,"100%");assert.equal(stack.parent.props.style.flex,1);assert.equal(stack.parent.props.style.minWidth,0);
  assert.equal(stack.props.screenOptions.contentStyle.width,"100%");assert.equal(stack.props.screenOptions.contentStyle.flex,1);
 }finally{if(renderer)await act(async()=>renderer.unmount());}
});
