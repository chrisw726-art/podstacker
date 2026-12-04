const {test}=require('node:test'),assert=require('node:assert/strict'),React=require('react'),{create,act}=require('react-test-renderer'),load=require('./load-typescript.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;
const flush=()=>new Promise(setImmediate),sharing=load('src/lib/pinSharing.ts');
const pin={id:'pin',podcastId:'pod',episodeId:'episode',createdAt:1,positionSeconds:4925,endSeconds:5202,title:'It’s a big moment 🎙️',note:'PRIVATE NOTE DO NOT SEND',audioUrl:'https://cdn.example.com/episode.mp3',podcastArtwork:'file:///private/artwork.png',independentAudio:{uri:'file:///private/clip.m4a',durationSeconds:277,sizeBytes:1000,createdAt:1}};
const metadata={title:pin.title,podcast:'Café & 科学',episode:'The first épisode',audioUrl:pin.audioUrl,startSeconds:pin.positionSeconds,endSeconds:pin.endSeconds,artworkUrl:'https://example.com/artwork.jpg',episodeUrl:'https://example.com/episodes/one'};
const theme={brandPrimary:'#0ab',surfaceVariant:'#123',divider:'#345',textPrimary:'#fff',textSecondary:'#bbb',textTertiary:'#888',error:'#f55'};
function fixture(options={}){
 const calls=[],shareArguments=[],copies=[],prepared=[],dismissed='dismissedAction',shared='sharedAction';
 const module=load('src/components/SharePinSheet.tsx',{
  'react-native':{View:'View',Text:'Text',Pressable:'Pressable',Image:'Image',ScrollView:'ScrollView',Modal:'Modal',Share:{dismissedAction:dismissed,sharedAction:shared,async share(...args){shareArguments.push(args);calls.push(args[0]);return options.share?options.share(args[0]):{action:shared};}}},
  'expo-clipboard':{async setStringAsync(value){copies.push(value);return options.copy?options.copy(value):true;}},
  '@expo/vector-icons':{Ionicons:'Icon'},'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:24,bottom:24,left:0,right:0})},
  '../theme/ThemeProvider':{useTheme:()=>theme},'./Metal':{MetalSurface:props=>React.createElement('Surface',props,props.children),MetalButton:props=>React.createElement('Button',props,props.label)},
  '../lib/pinSharing':options.policy??sharing,'../lib/pinStoragePresentation':load('src/lib/pinStoragePresentation.ts'),
  '../lib/sharePinMetadata':{async preparePinShare(value){prepared.push(value);return options.prepare?options.prepare(value):{...metadata,title:value.title};}},
 });
 return{module,calls,shareArguments,copies,prepared,dismissed,shared,async mount(value=pin){let r;await act(async()=>{r=create(React.createElement(module.SharePinSheet,{pin:value,onClose:options.onClose||(()=>{})}));await flush();});return r;}};
}
function shareParams(value){const url=new URL(value),payload=url.searchParams.get('p');if(payload===null)return url.searchParams;const query=require('lz-string').decompressFromEncodedURIComponent(payload);assert.equal(typeof query,'string');return new URLSearchParams(query);}
const byId=(r,id)=>r.root.findAll(node=>node.props.testID===id).at(-1);
const words=r=>r.root.findAllByType('Text').map(n=>n.children.join('')).join(' ');
async function press(r,id){await act(async()=>{byId(r,id).props.onPress();await flush();});}
async function unmount(r){if(r)await act(async()=>r.unmount());}
function assertOnlyUrl(f,url){assert.deepEqual(f.calls,[{message:url}]);assert.equal(f.shareArguments[0].length,1);assert.deepEqual(Object.keys(f.calls[0]),['message']);assert.equal(f.calls[0].message,url);assert.equal(f.calls[0].message.trim(),url);assert.ok(!/[\n\t ]/.test(url));}

test('Share Pin preserves prepared artwork and metadata with exactly Share and Copy URL actions',async()=>{
 const f=fixture();let r;try{r=await f.mount();const text=words(r);assert.ok(text.includes(metadata.podcast));assert.ok(text.includes(metadata.episode));assert.ok(text.includes('4:37 clip'));assert.ok(text.includes('1:22:05'));assert.ok(text.includes('1:26:42'));assert.ok(text.includes('Private Pin notes stay private.'));assert.ok(!text.includes(pin.note));assert.deepEqual(byId(r,'share-pin-artwork').props.source,{uri:metadata.artworkUrl});assert.deepEqual(r.root.findAllByType('Button').map(n=>n.props.label),['Share','Copy URL']);for(const id of ['share-pin-message','share-pin-message-count','share-pin-link-format','share-pin-cancel'])assert.equal(byId(r,id),undefined);assert.equal(r.root.findAllByType('Input').length,0);assert.ok(!/Personal message|Compressed link|characters|Listen here:|Shared with PodStacker/.test(text));assert.deepEqual(f.calls,[]);assert.deepEqual(f.copies,[]);}finally{await unmount(r);}
});

test('opening sharing waits for validation before loading artwork and never loads unsafe raw snapshots',async()=>{
 let resolve;const f=fixture({prepare:()=>new Promise(done=>{resolve=done;})});let r;try{r=await f.mount();assert.ok(byId(r,'share-pin-loading'));assert.equal(r.root.findAllByType('Image').length,0);assert.equal(byId(r,'share-pin-send'),undefined);assert.equal(byId(r,'share-pin-copy'),undefined);await act(async()=>{resolve(metadata);await flush();});assert.deepEqual(byId(r,'share-pin-artwork').props.source,{uri:metadata.artworkUrl});}finally{await unmount(r);}
});

test('native Share receives ONLY the exact optimized URL with no title, subject, text wrappers or attachments',async()=>{
 const f=fixture();let r;try{r=await f.mount();await press(r,'share-pin-send');const url=sharing.buildPinShareUrl(metadata);assertOnlyUrl(f,url);assert.deepEqual(f.copies,[]);assert.ok(!JSON.stringify(f.calls).includes(pin.note));assert.ok(!JSON.stringify(f.calls).includes(pin.independentAudio.uri));assert.ok(!f.calls[0].message.includes('Shared with PodStacker'));const params=shareParams(url);assert.deepEqual([...params.keys()],['audio','title','podcast','episode','start','end','artwork','episodeUrl']);for(const [field,value]of Object.entries({audio:metadata.audioUrl,title:metadata.title,podcast:metadata.podcast,episode:metadata.episode,start:String(metadata.startSeconds),end:String(metadata.endSeconds),artwork:metadata.artworkUrl,episodeUrl:metadata.episodeUrl}))assert.equal(params.get(field),value);}finally{await unmount(r);}
});

test('Copy URL writes exactly the same optimized URL and confirms without opening native Share',async()=>{
 const f=fixture();let r;try{r=await f.mount();await press(r,'share-pin-copy');assert.deepEqual(f.copies,[sharing.buildPinShareUrl(metadata)]);assert.deepEqual(f.calls,[]);assert.equal(byId(r,'share-pin-status').children.join(''),'URL copied');}finally{await unmount(r);}
});

test('rapid share/copy taps start only one native action while busy and close/back cannot interrupt it',async()=>{
 let resolve,closed=0;const f=fixture({share:()=>new Promise(done=>{resolve=done;}),onClose:()=>closed++});let r;try{r=await f.mount();const share=byId(r,'share-pin-send'),copy=byId(r,'share-pin-copy');await act(async()=>{share.props.onPress();share.props.onPress();copy.props.onPress();byId(r,'share-pin-close').props.onPress();r.root.findByType('Modal').props.onRequestClose();await flush();});assert.equal(f.calls.length,1);assert.equal(f.copies.length,0);assert.equal(closed,0);assert.equal(byId(r,'share-pin-copy').props.disabled,true);assert.equal(byId(r,'share-pin-close').props.disabled,true);await act(async()=>{resolve({action:f.shared});await flush();});assert.equal(byId(r,'share-pin-copy').props.disabled,false);await press(r,'share-pin-copy');assert.equal(f.copies.length,1);}finally{await unmount(r);}
});

test('native cancellation and Android sharedAction do not falsely claim a Pin was sent or delivered',async()=>{
 for(const action of ['dismissedAction','sharedAction']){const f=fixture({share:async()=>({action})});let r;try{r=await f.mount();await press(r,'share-pin-send');const status=byId(r,'share-pin-status').children.join('');assert.ok(!/sent|posted|published|delivered/i.test(status));assert.equal(byId(r,'share-pin-send').props.disabled,false);}finally{await unmount(r);}}
});

test('native Share failures remain safe, preserve the same URL and allow retry or Copy URL',async()=>{
 let attempts=0;const f=fixture({share:async()=>{if(!attempts++)throw Error('https://private.example.com/audio?token=TOP_SECRET');return{action:'sharedAction'};}});let r;try{r=await f.mount();await press(r,'share-pin-send');assert.ok(words(r).includes('Could not open sharing options'));assert.ok(words(r).includes('Copy URL'));assert.ok(!words(r).includes('TOP_SECRET'));assert.equal(byId(r,'share-pin-copy').props.disabled,false);await press(r,'share-pin-copy');await press(r,'share-pin-send');const url=sharing.buildPinShareUrl(metadata);assert.deepEqual(f.copies,[url]);assert.deepEqual(f.calls,[{message:url},{message:url}]);assert.ok(!byId(r,'share-pin-error'));}finally{await unmount(r);}
});

for(const rejection of ['false','throw'])test('clipboard '+rejection+' failures are visible, safe and retryable',async()=>{
 let attempts=0;const f=fixture({copy:async()=>{if(++attempts>1)return true;if(rejection==='throw')throw Error('file:///private/device-identifier');return false;}});let r;try{r=await f.mount();await press(r,'share-pin-copy');assert.ok(words(r).includes('Could not copy the URL'));assert.ok(!words(r).includes('device-identifier'));assert.ok(!words(r).includes('URL copied'));await press(r,'share-pin-copy');assert.ok(words(r).includes('URL copied'));}finally{await unmount(r);}
});

test('safe metadata errors explain older/private Pins and retry can prepare recovered metadata',async()=>{
 let attempts=0;const f=fixture({prepare:async()=>{if(!attempts++)throw new sharing.PinShareError('MISSING_AUDIO','This older Pin is missing its original publisher audio URL.');return metadata;}});let r;try{r=await f.mount();assert.ok(words(r).includes('missing its original publisher audio URL'));assert.equal(byId(r,'share-pin-send'),undefined);assert.equal(r.root.findAllByType('Image').length,0);await press(r,'share-pin-retry');assert.ok(byId(r,'share-pin-send'));assert.equal(byId(r,'share-pin-error'),undefined);}finally{await unmount(r);}
});

test('stale preparation cannot appear or be copied under a newer selected Pin',async()=>{
 const pending=[];const f=fixture({prepare:value=>new Promise(resolve=>pending.push({value,resolve}))});let r;try{r=await f.mount();const second={...pin,id:'second',title:'Second moment'};await act(async()=>{r.update(React.createElement(f.module.SharePinSheet,{pin:second,onClose(){}}));await flush();});assert.equal(pending.length,2);await act(async()=>{pending[1].resolve({...metadata,title:second.title});await flush();});await act(async()=>{pending[0].resolve({...metadata,title:'Wrong old moment'});await flush();});assert.ok(words(r).includes(second.title));assert.ok(!words(r).includes('Wrong old moment'));await press(r,'share-pin-copy');assert.deepEqual(f.copies,[sharing.buildPinShareUrl({...metadata,title:second.title})]);}finally{await unmount(r);}
});

test('one shared provider opens one fresh sheet and close/reopen performs no native share or copy',async()=>{
 const f=fixture();let open,r;function Consumer(){open=f.module.useSharePin().openSharePin;return React.createElement('Child');}try{await act(async()=>{r=create(React.createElement(f.module.SharePinProvider,null,React.createElement(Consumer)));await flush();});assert.equal(r.root.findAllByType('Modal').length,0);await act(async()=>{open(pin);await flush();});assert.equal(r.root.findAllByType('Modal').length,1);await press(r,'share-pin-close');assert.equal(r.root.findAllByType('Modal').length,0);await act(async()=>{open(pin);await flush();});assert.equal(r.root.findAllByType('Modal').length,1);assert.equal(byId(r,'share-pin-message'),undefined);assert.deepEqual(f.calls,[]);assert.deepEqual(f.copies,[]);}finally{await unmount(r);}
});

test('Android Back closes the idle Share Pin window without sharing anything',async()=>{
 let closed=0;const f=fixture({onClose:()=>closed++});let r;try{r=await f.mount();await act(async()=>r.root.findByType('Modal').props.onRequestClose());assert.equal(closed,1);assert.deepEqual(f.calls,[]);assert.deepEqual(f.copies,[]);}finally{await unmount(r);}
});

test('both compressed and original forms preserve eight fields and Share/Copy receive the identical bare URL',async()=>{
 const examples=[{format:'uncompressed',metadata:{...metadata,title:'A',podcast:'P',episode:'E'}},{format:'compressed',metadata:{...metadata,title:'Science news and local discoveries '.repeat(8),episode:'An extended science discussion with listeners '.repeat(5),audioUrl:'https://dts.podtrac.com/redirect.mp3/media.publisher.com/episodes/science-discussion.mp3?utm_source=podstacker&utm_medium=podcast'}}];
 for(const example of examples){const links=sharing.buildPinShareLinks(example.metadata);assert.equal(links.format,example.format);const f=fixture({prepare:async()=>example.metadata});let r;try{r=await f.mount();assert.equal(byId(r,'share-pin-link-format'),undefined);await press(r,'share-pin-copy');await press(r,'share-pin-send');assert.deepEqual(f.copies,[links.url]);assertOnlyUrl(f,links.url);const params=shareParams(links.url);assert.deepEqual([...params.keys()],['audio','title','podcast','episode','start','end','artwork','episodeUrl']);for(const [key,value]of Object.entries({audio:example.metadata.audioUrl,title:example.metadata.title.trim(),podcast:example.metadata.podcast,episode:example.metadata.episode.trim(),start:String(example.metadata.startSeconds),end:String(example.metadata.endSeconds),artwork:example.metadata.artworkUrl,episodeUrl:example.metadata.episodeUrl}))assert.equal(params.get(key),value);assert.equal(params.has('note'),false);}finally{await unmount(r);}}
});

test('codec failure still shares and copies the complete validated original URL with no diagnostic or private exception text',async()=>{
 const failure=load('src/lib/pinSharing.ts',{'lz-string':{compressToEncodedURIComponent(){throw Error('PRIVATE_CODEC_EXCEPTION https://private.example.org/?token=SECRET');}}});const f=fixture({policy:failure});let r;try{r=await f.mount();const links=failure.buildPinShareLinks(metadata);assert.equal(links.fallbackReason,'compression-failed');assert.equal(byId(r,'share-pin-link-format'),undefined);assert.ok(!/PRIVATE_CODEC|SECRET|Compression was unavailable/.test(words(r)));await press(r,'share-pin-copy');await press(r,'share-pin-send');assert.deepEqual(f.copies,[links.url]);assertOnlyUrl(f,links.url);}finally{await unmount(r);}
});

