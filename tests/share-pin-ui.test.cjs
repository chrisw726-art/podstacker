const {test}=require('node:test'),assert=require('node:assert/strict'),React=require('react'),{create,act}=require('react-test-renderer'),load=require('./load-typescript.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;
const flush=()=>new Promise(setImmediate),sharing=load('src/lib/pinSharing.ts');
const pin={id:'pin',podcastId:'pod',episodeId:'episode',createdAt:1,positionSeconds:4925,endSeconds:5202,title:'It’s a big moment 🎙️',note:'PRIVATE NOTE DO NOT SEND',audioUrl:'https://cdn.example.com/episode.mp3',podcastArtwork:'file:///private/artwork.png',independentAudio:{uri:'file:///private/clip.m4a',durationSeconds:277,sizeBytes:1000,createdAt:1}};
const metadata={title:pin.title,podcast:'Café & 科学',episode:'The first épisode',audioUrl:pin.audioUrl,startSeconds:pin.positionSeconds,endSeconds:pin.endSeconds,artworkUrl:'https://example.com/artwork.jpg',episodeUrl:'https://example.com/episodes/one'};
const theme={brandPrimary:'#0ab',surfaceVariant:'#123',divider:'#345',textPrimary:'#fff',textSecondary:'#bbb',textTertiary:'#888',error:'#f55'};
function fixture(options={}){
 const calls=[],copies=[],prepared=[],dismissed='dismissedAction',shared='sharedAction';
 const module=load('src/components/SharePinSheet.tsx',{
  'react-native':{View:'View',Text:'Text',Pressable:'Pressable',Image:'Image',ScrollView:'ScrollView',TextInput:'Input',Modal:'Modal',KeyboardAvoidingView:'Keyboard',Platform:{OS:'android'},Share:{dismissedAction:dismissed,sharedAction:shared,async share(value){calls.push(value);return options.share?options.share(value):{action:shared};}}},
  'expo-clipboard':{async setStringAsync(value){copies.push(value);return options.copy?options.copy(value):true;}},
  '@expo/vector-icons':{Ionicons:'Icon'},'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:24,bottom:24,left:0,right:0})},
  '../theme/ThemeProvider':{useTheme:()=>theme},'./Metal':{MetalSurface:props=>React.createElement('Surface',props,props.children),MetalButton:props=>React.createElement('Button',props,props.label)},
  '../lib/pinSharing':sharing,'../lib/pinStoragePresentation':load('src/lib/pinStoragePresentation.ts'),
  '../lib/sharePinMetadata':{async preparePinShare(value){prepared.push(value);return options.prepare?options.prepare(value):{...metadata,title:value.title};}},
 });
 return{module,calls,copies,prepared,dismissed,shared,async mount(value=pin){let r;await act(async()=>{r=create(React.createElement(module.SharePinSheet,{pin:value,onClose:options.onClose||(()=>{})}));await flush();});return r;}};
}
const byId=(r,id)=>r.root.findAll(node=>node.props.testID===id).at(-1);
const words=r=>r.root.findAllByType('Text').map(n=>n.children.join('')).join(' ');
async function press(r,id){await act(async()=>{byId(r,id).props.onPress();await flush();});}
async function type(r,value){await act(async()=>byId(r,'share-pin-message').props.onChangeText(value));}

test('Share Pin previews only prepared metadata and original duration/timestamps, with no private note or local artwork',async()=>{
 const f=fixture();let r;try{r=await f.mount();const text=words(r);assert.ok(text.includes(metadata.podcast));assert.ok(text.includes(metadata.episode));assert.ok(text.includes('4:37 clip'));assert.ok(text.includes('1:22:05'));assert.ok(text.includes('1:26:42'));assert.ok(!text.includes(pin.note));assert.deepEqual(byId(r,'share-pin-artwork').props.source,{uri:metadata.artworkUrl});assert.equal(byId(r,'share-pin-message').props.value,'');assert.deepEqual(f.calls,[]);assert.deepEqual(f.copies,[]);}finally{if(r)await act(async()=>r.unmount());}
});
test('opening sharing waits for validation before loading artwork; unsafe raw snapshot artwork is never loaded',async()=>{
 let resolve;const f=fixture({prepare:()=>new Promise(done=>{resolve=done;})});let r;try{r=await f.mount();assert.ok(byId(r,'share-pin-loading'));assert.equal(r.root.findAllByType('Image').length,0);await act(async()=>{resolve(metadata);await flush();});assert.deepEqual(byId(r,'share-pin-artwork').props.source,{uri:metadata.artworkUrl});}finally{if(r)await act(async()=>r.unmount());}
});
test('native Share receives the encoded web link and optional personalized message, never notes or clip files',async()=>{
 const f=fixture();let r;try{r=await f.mount();await type(r,'You need to hear this! 🎧');await press(r,'share-pin-send');assert.equal(f.calls.length,1);const value=f.calls[0],url=sharing.buildPinShareUrl(metadata);assert.deepEqual(Object.keys(value).sort(),['message','title']);assert.equal(value.title,pin.title);assert.ok(value.message.includes('You need to hear this! 🎧'));assert.ok(value.message.includes(url));assert.ok(value.message.includes('Shared with PodStacker.'));assert.ok(!value.message.includes(pin.note));assert.ok(!value.message.includes(pin.independentAudio.uri));const params=new URL(url).searchParams;assert.equal(params.get('start'),'4925');assert.equal(params.get('end'),'5202');assert.equal(params.get('audio'),pin.audioUrl);}finally{if(r)await act(async()=>r.unmount());}
});
test('Copy Link writes only the URL and gives visible confirmation independently of the message',async()=>{
 const f=fixture();let r;try{r=await f.mount();await type(r,'Personal text');await press(r,'share-pin-copy');assert.deepEqual(f.copies,[sharing.buildPinShareUrl(metadata)]);assert.deepEqual(f.calls,[]);assert.equal(byId(r,'share-pin-status').children.join(''),'Link copied');}finally{if(r)await act(async()=>r.unmount());}
});
test('rapid share/copy taps start one native action until the first action settles',async()=>{
 let resolve;const f=fixture({share:()=>new Promise(done=>{resolve=done;})});let r;try{r=await f.mount();const share=byId(r,'share-pin-send'),copy=byId(r,'share-pin-copy');await act(async()=>{share.props.onPress();share.props.onPress();copy.props.onPress();await flush();});assert.equal(f.calls.length,1);assert.equal(f.copies.length,0);assert.equal(byId(r,'share-pin-copy').props.disabled,true);await act(async()=>{resolve({action:f.shared});await flush();});assert.equal(byId(r,'share-pin-copy').props.disabled,false);await press(r,'share-pin-copy');assert.equal(f.copies.length,1);}finally{if(r)await act(async()=>r.unmount());}
});
test('share cancellation and Android sharedAction do not falsely report a sent or published Pin',async()=>{
 for(const action of ['dismissedAction','sharedAction']){const f=fixture({share:async()=>({action})});let r;try{r=await f.mount();await press(r,'share-pin-send');assert.ok(byId(r,'share-pin-status'));const status=byId(r,'share-pin-status').children.join('');assert.ok(!/sent|posted|published|delivered/i.test(status));assert.equal(byId(r,'share-pin-send').props.disabled,false);}finally{if(r)await act(async()=>r.unmount());}}
});
test('native Share failures show a generic safe explanation without leaking the native error URL',async()=>{
 const secret='https://private.example.com/audio?token=TOP_SECRET';const f=fixture({share:async()=>{throw Error(secret);}});let r;try{r=await f.mount();await type(r,'Keep my draft');await press(r,'share-pin-send');assert.ok(words(r).includes('Could not open sharing options'));assert.ok(!words(r).includes('TOP_SECRET'));assert.equal(byId(r,'share-pin-message').props.value,'Keep my draft');assert.equal(byId(r,'share-pin-copy').props.disabled,false);}finally{if(r)await act(async()=>r.unmount());}
});
for(const rejection of ['false','throw'])test('clipboard '+rejection+' failures are visible, safe and retryable',async()=>{
 let attempts=0;const f=fixture({copy:async()=>{attempts++;if(attempts>1)return true;if(rejection==='throw')throw Error('file:///private/device-identifier');return false;}});let r;try{r=await f.mount();await press(r,'share-pin-copy');assert.ok(words(r).includes('Could not copy the link'));assert.ok(!words(r).includes('device-identifier'));assert.ok(!words(r).includes('Link copied'));await press(r,'share-pin-copy');assert.ok(words(r).includes('Link copied'));}finally{if(r)await act(async()=>r.unmount());}
});
test('safe metadata errors explain unshareable older/private Pins and retry can prepare recovered metadata',async()=>{
 let attempts=0;const f=fixture({prepare:async()=>{if(!attempts++)throw new sharing.PinShareError('MISSING_AUDIO','This older Pin is missing its original publisher audio URL.');return metadata;}});let r;try{r=await f.mount();assert.ok(words(r).includes('missing its original publisher audio URL'));assert.equal(byId(r,'share-pin-send'),undefined);assert.equal(r.root.findAllByType('Image').length,0);await press(r,'share-pin-retry');assert.ok(byId(r,'share-pin-send'));assert.equal(byId(r,'share-pin-error'),undefined);}finally{if(r)await act(async()=>r.unmount());}
});
test('overlong personal messages remain intact, disable Share and do not stop Copy Link',async()=>{
 const f=fixture();let r;try{r=await f.mount();const message='x'.repeat(sharing.MAX_PERSONAL_MESSAGE_LENGTH+1);await type(r,message);assert.equal(byId(r,'share-pin-message').props.value,message);assert.equal(byId(r,'share-pin-send').props.disabled,true);assert.equal(byId(r,'share-pin-copy').props.disabled,false);assert.ok(words(r).includes('Please shorten your message'));await press(r,'share-pin-copy');assert.deepEqual(f.copies,[sharing.buildPinShareUrl(metadata)]);assert.equal(f.calls.length,0);}finally{if(r)await act(async()=>r.unmount());}
});
test('stale metadata responses cannot appear under a newer Pin',async()=>{
 const pending=[];const f=fixture({prepare:value=>new Promise(resolve=>pending.push({value,resolve}))});let r;try{r=await f.mount();const second={...pin,id:'second',title:'Second moment'};await act(async()=>{r.update(React.createElement(f.module.SharePinSheet,{pin:second,onClose(){}}));await flush();});assert.equal(pending.length,2);await act(async()=>{pending[1].resolve({...metadata,title:second.title});await flush();});await act(async()=>{pending[0].resolve({...metadata,title:'Wrong old moment'});await flush();});assert.ok(words(r).includes(second.title));assert.ok(!words(r).includes('Wrong old moment'));assert.equal(byId(r,'share-pin-message').props.value,'');}finally{if(r)await act(async()=>r.unmount());}
});
test('the shared provider opens one sheet, resets drafts on reopen, and closing performs no sharing',async()=>{
 const f=fixture();let open,r;function Consumer(){open=f.module.useSharePin().openSharePin;return React.createElement('Child');}try{await act(async()=>{r=create(React.createElement(f.module.SharePinProvider,null,React.createElement(Consumer)));await flush();});assert.equal(r.root.findAllByType('Modal').length,0);await act(async()=>{open(pin);await flush();});assert.equal(r.root.findAllByType('Modal').length,1);await type(r,'Old draft');await press(r,'share-pin-cancel');assert.equal(r.root.findAllByType('Modal').length,0);await act(async()=>{open(pin);await flush();});assert.equal(byId(r,'share-pin-message').props.value,'');assert.deepEqual(f.calls,[]);assert.deepEqual(f.copies,[]);}finally{if(r)await act(async()=>r.unmount());}
});
