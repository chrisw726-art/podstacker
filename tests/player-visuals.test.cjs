const {test}=require('node:test'),assert=require('node:assert/strict'),React=require('react'),{create,act}=require('react-test-renderer'),load=require('./load-typescript.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;const flush=()=>new Promise(setImmediate);
const theme={appBackground:'#07151a',surfaceVariant:'#13292e',textPrimary:'#fff',textSecondary:'#bcd',textTertiary:'#89a',brandPrimary:'#32c7b0',brandSecondary:'#6ce2d3',divider:'#234'};
function artworkApi(){return load('src/components/player/PlayerArtwork.tsx',{'react-native':{View:'View',Text:'Text',Image:'Image',StyleSheet:{absoluteFillObject:{position:'absolute',top:0,left:0,right:0,bottom:0}}},'@expo/vector-icons':{Ionicons:'Icon'},'expo-linear-gradient':{LinearGradient:'Gradient'},'../../theme/ThemeProvider':{useTheme:()=>theme},'../../theme/themes':{getMetalPalette:()=>({rim:['#123','#456'],subtleFace:['#123','#234']})}});}
test('artwork prefers genuine episode images before Pin and podcast artwork, deduplicating fallbacks',()=>{
 const api=artworkApi();assert.deepEqual(api.playerArtworkCandidates({artworkUrl:'episode',imageUrl:'episode'},{artworkUrl:'podcast',artwork:'podcast'},{episodeImage:'pin-episode',podcastArtwork:'snapshot'}),['episode','pin-episode','podcast','snapshot']);
});
test('artwork preserves its square proportions and falls back through real sources before the branded empty state',async()=>{
 const Artwork=artworkApi().default;let r;try{await act(async()=>{r=create(React.createElement(Artwork,{episode:{artworkUrl:'ep',title:'Episode'},podcast:{artworkUrl:'pod'},size:170}));await flush();});
 const image=()=>r.root.findAllByType('Image')[0];assert.equal(image().props.source.uri,'ep');assert.equal(image().props.resizeMode,'contain');
 const frame=r.root.findAllByType('Gradient')[0];assert.equal(frame.props.style[0].width,170);assert.equal(frame.props.style[0].height,170);
 await act(async()=>image().props.onError());assert.equal(image().props.source.uri,'pod');
 await act(async()=>image().props.onError());assert.equal(image(),undefined);assert.ok(r.root.findAllByType('Text').some(n=>n.children.join('')==='PODSTACKER'));
 }finally{if(r)await act(async()=>r.unmount());}
});
test('a different episode clears failed artwork without changing podcast or playback data',async()=>{
 const Artwork=artworkApi().default;let r;try{await act(async()=>{r=create(React.createElement(Artwork,{episode:{artworkUrl:'first'},size:120}));await flush();});
 await act(async()=>r.root.findByType('Image').props.onError());assert.equal(r.root.findAllByType('Image').length,0);
 await act(async()=>{r.update(React.createElement(Artwork,{episode:{artworkUrl:'second'},size:120}));await flush();});assert.equal(r.root.findByType('Image').props.source.uri,'second');
 }finally{if(r)await act(async()=>r.unmount());}
});
