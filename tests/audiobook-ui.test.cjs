const {test}=require("node:test"),assert=require("node:assert/strict"),React=require("react"),{create,act}=require("react-test-renderer"),load=require("./load-typescript.cjs");
global.IS_REACT_ACT_ENVIRONMENT=true;
const flush=()=>new Promise(setImmediate),theme={brandPrimary:"#23b7a8",textPrimary:"#fff",textSecondary:"#aaa",textTertiary:"#777",error:"#f66",appBackground:"#111",surface:"#222",surfaceVariant:"#333",divider:"#444"};
const RN={View:"View",Text:"Text",Pressable:"Pressable",Image:"Image",TextInput:"TextInput",ActivityIndicator:"ActivityIndicator",ScrollView:p=>React.createElement("ScrollView",p,p.children),FlatList:p=>React.createElement("List",p,p.ListHeaderComponent,p.data.length?p.data.map(item=>React.createElement("Row",{key:item.id},p.renderItem({item}))):p.ListEmptyComponent,p.ListFooterComponent)};
const metal={MetalSurface:p=>React.createElement("Surface",p,p.children),MetalButton:p=>React.createElement("Pressable",p,React.createElement("Text",null,p.label)),MetalPlayButton:p=>React.createElement("Pressable",p)};
const book={id:"42",source:"librivox",title:"A Real Catalog Book",authors:["Author"],narrators:["Narrator"],genres:[{id:"History",name:"History"}],url:"https://librivox.org/book",chapters:[0,1].map(index=>({id:"librivox:book:42:chapter:"+index,bookId:"42",index,title:"Chapter "+index,audioUrl:"https://archive.org/audio"+index+".mp3",durationSeconds:90}))};
const texts=root=>root.findAllByType("Text").map(n=>n.children.join("")).join(" ");
test("catalog uses source genres and search controls, without pretending narrator search is supported",async()=>{
 const calls=[],common={"react-native":RN,"@expo/vector-icons":{Ionicons:"Icon"},"../../theme/ThemeProvider":{useTheme:()=>theme},"../Metal":metal,"./BookCard":{default:({book})=>React.createElement("Text",null,book.title)}};
 const api={narratorSearchSupported:false,searchAudiobooks:async(q,by,page)=>{calls.push(["search",q,by,page]);return[book];},getAudiobookCategories:async()=>[{id:"real-history",name:"History"}],browseAudiobooks:async(id,page)=>{calls.push(["browse",id,page]);return[book];}};
 const Screen=load("src/components/audiobooks/Catalog.tsx",{...common,"../../lib/librivox":api}).default;
 let renderer;
 try {
  await act(async()=>{renderer=create(React.createElement(Screen));await flush();});
  assert.deepEqual(calls[0],["search","","title",1]);assert.match(texts(renderer.root),/does not support narrator search/);
  assert.ok(!renderer.root.findAllByType("Pressable").some(n=>texts(n)==="Narrator"));
  await act(async()=>renderer.unmount());
  await act(async()=>{renderer=create(React.createElement(Screen,{categoryMode:true}));await flush();});
  const category=renderer.root.findAllByType("Pressable").find(n=>n.props.testID==="book-category-real-history");
  await act(async()=>{category.props.onPress();await flush();});
  assert.ok(calls.some(call=>call[0]==="browse"&&call[1]==="real-history"&&call[2]===1));
 }finally{if(renderer)await act(async()=>renderer.unmount());}
});
test("book details stay usable from saved metadata offline, and downloads never start playback",async()=>{
 const calls=[],alerts=[];
 const downloads={records:[],ready:true};
 const state={useAudiobookDownloads:()=>downloads,useAudiobookProgress:()=>({}),getCachedAudiobook:async()=>book,cacheAudiobook:async()=>{},enqueueAudiobookChapters:async(_book,chapters)=>calls.push(["download",chapters?.length??book.chapters.length]),deleteAudiobookAudio:async()=>{},pauseAudiobookDownload:async()=>{}};
 const playback={chapterProgress:()=>({position:0,duration:90,ratio:0}),chooseResumeChapter:()=>book.chapters[0],formatBookDuration:()=>"1 min",playAudiobookChapter:async(_player,_book,chapter)=>calls.push(["play",chapter.id])};
 const Screen=load("src/components/audiobooks/BookDetail.tsx",{"react-native":{...RN,Alert:{alert:(...args)=>alerts.push(args)}},"expo-router":{useLocalSearchParams:()=>({bookId:"42"}),useRouter:()=>({back(){}})},"@expo/vector-icons":{Ionicons:"Icon"},"../../theme/ThemeProvider":{useTheme:()=>theme},"../../state/player":{usePlayer:()=>({episode:null,pin:null,playing:false})},"../Metal":metal,"../../lib/librivox":{getAudiobook:async()=>{throw Error("Offline");}},"../../lib/audiobookPlayback":playback,"../../state/audiobookDownloads":state}).default;
 let renderer;
 try {
  await act(async()=>{renderer=create(React.createElement(Screen));await flush();});
  assert.match(texts(renderer.root),/A Real Catalog Book/);assert.match(texts(renderer.root),/saved book details/);
  const download=renderer.root.findAllByType("Pressable").find(n=>n.props.testID==="audiobook-download-all");
  await act(async()=>download.props.onPress());assert.deepEqual(calls,[]);
  await act(async()=>alerts.at(-1)[2].find(item=>item.text==="Download").onPress());
  assert.deepEqual(calls,[["download",2]]);
  const play=renderer.root.findAllByType("Pressable").find(n=>n.props.testID==="audiobook-resume");
  await act(async()=>play.props.onPress());assert.equal(calls.at(-1)[0],"play");
 }finally{if(renderer)await act(async()=>renderer.unmount());}
});
test("book cards expose real metadata and route to their book identity",async()=>{
 const calls=[];
 const Card=load("src/components/audiobooks/BookCard.tsx",{"react-native":RN,"@expo/vector-icons":{Ionicons:"Icon"},"expo-router":{useRouter:()=>({push:route=>calls.push(route)})},"../../theme/ThemeProvider":{useTheme:()=>theme},"../Metal":metal,"../../lib/audiobookPlayback":{formatBookDuration:()=>undefined}}).default;
 let renderer;
 try{await act(async()=>{renderer=create(React.createElement(Card,{book}));});assert.match(texts(renderer.root),/A Real Catalog Book/);await act(async()=>renderer.root.findByType("Pressable").props.onPress());assert.deepEqual(calls,["/audiobooks/book/42"]);}
 finally{if(renderer)await act(async()=>renderer.unmount());}
});

test("audiobook downloads Pause never switches away from a streaming chapter of the same book",async()=>{
 const calls=[],record={chapter:book.chapters[0],bookId:"42",bookTitle:book.title,authors:book.authors,status:"done",progress:1};
 const player={episode:{id:book.chapters[1].id,bookId:"42",mediaKind:"audiobook"},pin:null,playing:true,pause:async()=>calls.push("pause")};
 const Screen=load("src/components/audiobooks/Downloads.tsx",{"react-native":{...RN,Alert:{alert(){}}},"expo-router":{useRouter:()=>({push(){}})},"@expo/vector-icons":{Ionicons:"Icon"},"../../theme/ThemeProvider":{useTheme:()=>theme},"../../state/player":{usePlayer:()=>player},"../Metal":metal,"../../state/audiobookDownloads":{useAudiobookDownloads:()=>({records:[record],ready:true}),useAudiobookProgress:()=>({}),getCachedAudiobook:async()=>book},"../../lib/audiobookPlayback":{formatBookDuration:()=>undefined,chooseResumeChapter:()=>{calls.push("choose");return book.chapters[0];},playAudiobookChapter:async()=>calls.push("play")} }).default;
 let renderer;try{
  await act(async()=>{renderer=create(React.createElement(Screen));await flush();});
  const pause=renderer.root.findAllByType("Pressable").find(node=>node.props.label==="Pause");
  assert.ok(pause);assert.equal(pause.props.disabled,false);
  await act(async()=>pause.props.onPress());assert.deepEqual(calls,["pause"]);
 }finally{if(renderer)await act(async()=>renderer.unmount());}
});

test("audiobook overview bounds long metadata but exposes every detail on demand in a full-width list",async()=>{
 const longBook={...book,title:"An extremely long catalog title ".repeat(10),authors:Array.from({length:15},(_,i)=>"Author "+i),narrators:Array.from({length:25},(_,i)=>"Reader "+i),description:"Full description content ".repeat(80)};
 const calls=[];
 const state={useAudiobookDownloads:()=>({records:[],ready:true}),useAudiobookProgress:()=>({}),getCachedAudiobook:async()=>longBook,cacheAudiobook:async()=>{},enqueueAudiobookChapters:async()=>{},deleteAudiobookAudio:async()=>{},pauseAudiobookDownload:async()=>{}};
 const playback={chapterProgress:()=>({position:0,duration:90,ratio:0}),chooseResumeChapter:()=>longBook.chapters[0],formatBookDuration:()=>"1 min",playAudiobookChapter:async()=>calls.push("play")};
 const Screen=load("src/components/audiobooks/BookDetail.tsx",{"react-native":{...RN,Alert:{alert(){}}},"expo-router":{useLocalSearchParams:()=>({bookId:"42"}),useRouter:()=>({back(){}})},"@expo/vector-icons":{Ionicons:"Icon"},"../../theme/ThemeProvider":{useTheme:()=>theme},"../../state/player":{usePlayer:()=>({episode:null,pin:null,playing:false})},"../Metal":metal,"../../lib/librivox":{getAudiobook:async()=>{throw Error("Offline");}},"../../lib/audiobookPlayback":playback,"../../state/audiobookDownloads":state}).default;
 let renderer;try{
  await act(async()=>{renderer=create(React.createElement(Screen));await flush();});
  const list=renderer.root.findByType("List");assert.equal(list.props.style.flex,1);assert.equal(list.props.style.width,"100%");
  const title=()=>renderer.root.findAllByType("Text").find(n=>n.children.join("")===longBook.title);
  const narration=()=>renderer.root.findAllByType("Text").find(n=>n.children.join("").startsWith("Narrated by"));
  assert.equal(title().props.numberOfLines,3);assert.equal(narration().props.numberOfLines,2);
  assert.ok(!texts(renderer.root).includes(longBook.description));
  const toggle=()=>renderer.root.findAllByType("Pressable").find(n=>n.props.testID==="audiobook-details-toggle");
  assert.equal(toggle().props.accessibilityState.expanded,false);
  await act(async()=>toggle().props.onPress());
  assert.equal(title().props.numberOfLines,undefined);assert.equal(narration().props.numberOfLines,undefined);
  assert.ok(texts(renderer.root).includes(longBook.description));assert.equal(toggle().props.accessibilityState.expanded,true);
  assert.equal(list.props.data.length,longBook.chapters.length);assert.deepEqual(calls,[]);
  await act(async()=>toggle().props.onPress());assert.equal(title().props.numberOfLines,3);
 }finally{if(renderer)await act(async()=>renderer.unmount());}
});
