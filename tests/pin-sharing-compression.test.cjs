const {test}=require('node:test'),assert=require('node:assert/strict'),load=require('./load-typescript.cjs');
const codec=require('lz-string'),api=load('src/lib/pinSharing.ts');
const nativeUrl={URL:global.URL,URLSearchParams:global.URLSearchParams};
const expoUrl=require('whatwg-url-without-unicode');
const base=()=>({title:'A thoughtful moment from a podcast'.repeat(8),podcast:'The Podcast',episode:'An episode',audioUrl:'https://cdn.example.org/episode.mp3',startSeconds:4925.125,endSeconds:5202.75});
function using(implementation,fn){const previous={URL:global.URL,URLSearchParams:global.URLSearchParams};global.URL=implementation.URL;global.URLSearchParams=implementation.URLSearchParams;try{return fn();}finally{global.URL=previous.URL;global.URLSearchParams=previous.URLSearchParams;}}
function params(link){const url=new URL(link),payload=url.searchParams.get('p');return payload===null?url.searchParams:new URLSearchParams(codec.decompressFromEncodedURIComponent(payload));}
const mocked=compress=>load('src/lib/pinSharing.ts',{'lz-string':{compressToEncodedURIComponent:compress}});
const errorCode=(fn,code)=>assert.throws(fn,error=>error instanceof api.PinShareError&&error.code===code);
for(const [name,implementation] of [['Node URL',nativeUrl],['installed Expo Android URL',expoUrl]]){
 const run=(title,fn)=>test(name+': '+title,()=>using(implementation,fn));
 run('compressed link is a URI-component LZ query string with exact original parameters',()=>{
  const metadata=base(),result=api.buildPinShareLinks(metadata),outer=new URL(result.url),payload=outer.searchParams.get('p');
  assert.equal(result.format,'compressed');assert.deepEqual([...outer.searchParams.keys()],['p']);assert.equal(outer.origin+outer.pathname,api.PIN_SHARE_ENDPOINT);
  const decoded=codec.decompressFromEncodedURIComponent(payload);assert.equal(decoded,result.uncompressedUrl.slice(api.PIN_SHARE_ENDPOINT.length+1));assert.ok(!decoded.startsWith('{'));
  const q=new URLSearchParams(decoded);assert.deepEqual([...q.keys()],['audio','title','podcast','episode','start','end']);for(const field of ['title','podcast','episode'])assert.equal(q.get(field),metadata[field]);assert.equal(q.get('audio'),metadata.audioUrl);assert.equal(q.get('start'),'4925.125');assert.equal(q.get('end'),'5202.75');assert.ok(result.url.length<result.uncompressedUrl.length);assert.equal(api.buildPinShareUrl(metadata),result.url);
 });
 run('compressed and original optimized URLs each retain all eight fields as an exact URL-only payload',()=>{
  const example=require('./fixtures/pin-sharing-public-peptide-user-link.json');
  for(const row of [{format:'uncompressed',metadata:example.metadata},{format:'compressed',metadata:{...base(),artworkUrl:'https://images.example.org/cover.jpg',episodeUrl:'https://publisher.example.org/episode'}}]){
   const metadata={...row.metadata,note:'PRIVATE_NOTE_DO_NOT_SEND',notes:'PRIVATE_NOTES_DO_NOT_SEND'},before=JSON.stringify(metadata),result=api.buildPinShareLinks(metadata),url=api.buildPinShareUrl(metadata),q=params(url);assert.equal(result.format,row.format);assert.equal(url,result.url);assert.equal(url,url.trim());assert.ok(!/\s/.test(url));assert.deepEqual([...q.keys()],['audio','title','podcast','episode','start','end','artwork','episodeUrl']);
   for(const [key,expected]of Object.entries({audio:metadata.audioUrl,title:metadata.title,podcast:metadata.podcast,episode:metadata.episode,start:String(metadata.startSeconds),end:String(metadata.endSeconds),artwork:metadata.artworkUrl,episodeUrl:metadata.episodeUrl}))assert.equal(q.get(key),expected);assert.ok(!q.toString().includes('PRIVATE_NOTE'));assert.equal(JSON.stringify(metadata),before);
  }
 });
 run('literal plus in the actual compressed payload is encoded once and round trips',()=>{
  let found;for(let i=0;i<120&&!found;i++){const result=api.buildPinShareLinks({...base(),episode:'Episode '+i});if(result.format==='compressed'&&new URL(result.url).searchParams.get('p').includes('+'))found=result;}
  assert.ok(found,'actual codec fixture should exercise +');const payload=new URL(found.url).searchParams.get('p');assert.ok(found.url.includes('%2B'));assert.ok(!found.url.includes('%252B'));assert.equal(new URLSearchParams(found.url.split('?')[1]).get('p'),payload);assert.equal(codec.decompressFromEncodedURIComponent(payload),found.uncompressedUrl.slice(api.PIN_SHARE_ENDPOINT.length+1));
 });
 run('Unicode, punctuation, nested publisher redirects and optional metadata remain byte-for-byte values',()=>{
  const metadata={...base(),title:'日本語 🎙️ & + ? # / “moment” '.repeat(5),podcast:'Français — Schöne Grüße',episode:'A = B & C? 🏃',audioUrl:'https://dts.podtrac.com/redirect.mp3/feeds.soundcloud.com/stream/a.mp3?utm_source=PodStacker&redirect='+encodeURIComponent('https://cdn.example.org/a%20b.mp3?campaign=public&episode=4'),artworkUrl:'https://images.example.org/cover%20art.jpg?v=2',episodeUrl:'https://publisher.example.org/episode?id=4&campaign=public'};
  const result=api.buildPinShareLinks(metadata),q=params(result.url);for(const field of ['title','podcast','episode'])assert.equal(q.get(field),metadata[field].trim());assert.equal(q.get('audio'),metadata.audioUrl);assert.equal(q.get('artwork'),metadata.artworkUrl);assert.equal(q.get('episodeUrl'),metadata.episodeUrl);assert.equal(q.get('start'),String(metadata.startSeconds));assert.equal(q.get('end'),String(metadata.endSeconds));
 });
 run('independent/deleted-download Pins still use original remote audio and original episode times only',()=>{
  const metadata={...base(),independentAudio:{uri:'file:///private/device/pin.m4a',durationSeconds:277.625},positionSeconds:0,endSeconds:277.625,notes:'PRIVATE NOTES',note:'PRIVATE NOTE'};
  // Shareable metadata already carries original endSeconds; an independent file's
  // duration/URI and saved UI playback positions never supply these fields.
  metadata.endSeconds=5202.75;const before=JSON.stringify(metadata),q=params(api.buildPinShareUrl(metadata));assert.equal(q.get('audio'),metadata.audioUrl);assert.equal(q.get('start'),'4925.125');assert.equal(q.get('end'),'5202.75');assert.ok(!q.toString().includes('PRIVATE'));assert.ok(!q.toString().includes('file%3A'));assert.equal(JSON.stringify(metadata),before);
 });
 run('explicit uncompressed legacy URL preserves the original endpoint contract and can still be shared',()=>{
  const metadata={...base(),artworkUrl:'https://images.example.org/art.jpg',episodeUrl:'https://publisher.example.org/episode'};const url=api.buildUncompressedPinShareUrl(metadata),q=new URL(url).searchParams;assert.equal(q.has('p'),false);assert.deepEqual([...q.keys()],['audio','title','podcast','episode','start','end','artwork','episodeUrl']);assert.equal(q.get('audio'),metadata.audioUrl);assert.equal(url,api.PIN_SHARE_ENDPOINT+'?'+q.toString());
 });
 run('selection compares full encoded lengths, including plus escaping, and strictly rejects equal length savings',()=>{
  const metadata={...base(),title:'Short moment'},original=api.buildUncompressedPinShareUrl(metadata),overhead=api.PIN_SHARE_ENDPOINT.length+3;
  const equal=mocked(()=> 'A'.repeat(original.length-overhead)).buildPinShareLinks(metadata);assert.equal(equal.compressedUrl.length,original.length);assert.equal(equal.format,'uncompressed');assert.equal(equal.fallbackReason,'not-shorter');
  const plusCount=Math.ceil((original.length-overhead)/3);const plus=mocked(()=> '+'.repeat(plusCount)).buildPinShareLinks(metadata);assert.ok(plus.compressedPayloadLength<original.length);assert.ok(plus.compressedUrl.length>=original.length);assert.equal(plus.format,'uncompressed');assert.equal(plus.url,original);
 });
 run('codec exceptions, empty, non-string and malformed payloads fall back to the complete original link',()=>{
  const metadata=base(),expected=api.buildUncompressedPinShareUrl(metadata);for(const compress of [()=>{throw Error('Codec failed');},()=>'',()=>null,()=>undefined,()=>42,()=>'bad payload!']){const f=mocked(compress),result=f.buildPinShareLinks(metadata);assert.equal(result.format,'uncompressed');assert.equal(result.url,expected);assert.equal(result.fallbackReason,'compression-failed');assert.equal(f.buildPinShareUrl(metadata),expected);}
 });
 run('compressed URL serialization failure is distinct from codec failure and preserves the full original',()=>{
  const metadata=base(),expected=api.buildUncompressedPinShareUrl(metadata);
  class FailingOuterParams extends implementation.URLSearchParams {set(name,value){if(name==='p')throw Error('PRIVATE_RUNTIME_EXCEPTION https://private.example.org/?token=SECRET');return super.set(name,value);}}
  const result=using({URL:implementation.URL,URLSearchParams:FailingOuterParams},()=>api.buildPinShareLinks(metadata));
  assert.equal(result.format,'uncompressed');assert.equal(result.url,expected);assert.equal(result.fallbackReason,'compressed-url-encoding-failed');assert.ok(result.compressedPayloadLength>0);assert.equal(result.compressedUrl,undefined);
  const codecFailure=mocked(()=>{throw Error('SECRET_CODEC_EXCEPTION');}).buildPinShareLinks(metadata);assert.equal(codecFailure.fallbackReason,'compression-failed');
  for(const value of [result,codecFailure]){assert.equal(value.url,expected);assert.ok(!JSON.stringify(value).includes('SECRET'));}
 });
 run('website compressed-payload 4096-character limit is inclusive and 4097 falls back',()=>{
  const metadata={...base(),title:'Public episode details '.repeat(400)};
  const allowed=mocked(()=> 'A'.repeat(4096)).buildPinShareLinks(metadata);assert.equal(allowed.format,'compressed');assert.equal(allowed.compressedPayloadLength,4096);
  const over=mocked(()=> 'A'.repeat(4097)).buildPinShareLinks(metadata);assert.equal(over.format,'uncompressed');assert.equal(over.fallbackReason,'compressed-payload-limit');assert.equal(over.compressedPayloadLength,4097);assert.equal(over.url,api.buildUncompressedPinShareUrl(metadata));assert.equal(over.compressedUrl,undefined);
 });
 run('16384-character query limit permits exact-boundary compression and rejects an unusable longer query without invoking codec',()=>{
  const tiny={...base(),title:'x'},fixed=api.buildUncompressedPinShareUrl(tiny).split('?')[1].length-1;
  const exact={...tiny,title:'x'.repeat(api.MAX_DECOMPRESSED_PIN_QUERY_LENGTH-fixed)};const result=api.buildPinShareLinks(exact);assert.equal(result.queryLength,16384);assert.equal(result.format,'compressed');assert.ok(result.uncompressedUrl.length>api.MAX_PIN_SHARE_URL_LENGTH);assert.equal(params(result.url).get('title'),exact.title);
  let calls=0;const f=mocked(()=>{calls++;return'A';});assert.throws(()=>f.buildPinShareLinks({...exact,title:exact.title+'x'}),e=>e.code==='URL_TOO_LONG');assert.equal(calls,0);
 });
 run('existing 16000-character final original-link limit is retained without premature rejection of a valid compressed rescue',()=>{
  const tiny={...base(),title:'x'},fixed=api.buildUncompressedPinShareUrl(tiny).length-1;
  const exact={...tiny,title:'x'.repeat(api.MAX_PIN_SHARE_URL_LENGTH-fixed)};assert.equal(api.buildUncompressedPinShareUrl(exact).length,16000);
  const over={...exact,title:exact.title+'x'};errorCode(()=>api.buildUncompressedPinShareUrl(over),'URL_TOO_LONG');const result=api.buildPinShareLinks(over);assert.equal(result.format,'compressed');assert.equal(params(result.url).get('title'),over.title);assert.equal(result.uncompressedUrl.length,16001);
 });
 run('privacy and timestamp validation happen before any compressor invocation, including fallback failures',()=>{
  let calls=0;const f=mocked(()=>{calls++;throw Error('codec');});for(const metadata of [{...base(),audioUrl:'https://audio.example.org/a?token=SECRET'},{...base(),feedUrl:'https://user:SECRET@feeds.example.org/rss'},{...base(),artworkUrl:'file:///private/a.jpg'},{...base(),startSeconds:-1},{...base(),episode:''}])assert.throws(()=>f.buildPinShareLinks(metadata),e=>e instanceof f.PinShareError&&!e.message.includes('SECRET'));assert.equal(calls,0);
 });
 run('no field truncation or silent source alteration is used when both representations are unusable',()=>{
  const metadata={...base(),title:'x'.repeat(16100)},before=JSON.stringify(metadata),f=mocked(()=> 'A'.repeat(4097));assert.throws(()=>f.buildPinShareLinks(metadata),e=>e.code==='URL_TOO_LONG');assert.equal(JSON.stringify(metadata),before);
 });
 run('actual codec works without Node Buffer or browser atob and returns only the optimized URL',()=>{
  const originalBuffer=global.Buffer,originalAtob=global.atob;try{global.Buffer=undefined;global.atob=undefined;const metadata=base(),url=api.buildPinShareUrl(metadata);assert.equal(url,api.buildPinShareLinks(metadata).url);assert.equal(url,url.trim());assert.ok(!/\s/.test(url));assert.equal(params(url).get('audio'),metadata.audioUrl);}finally{global.Buffer=originalBuffer;global.atob=originalAtob;}
 });
}


test('exact user-pasted public link legitimately retains the shorter original with no codec error',()=>{
 const example=require('./fixtures/pin-sharing-public-peptide-user-link.json');assert.match(example.classification,/Exact user-pasted public link/);const result=api.buildPinShareLinks(example.metadata);
 assert.equal(result.uncompressedUrl.length,example.expected.originalCharacters);assert.equal(result.compressedUrl.length,example.expected.compressedCharacters);assert.equal(result.format,example.expected.selectedFormat);assert.equal(result.fallbackReason,'not-shorter');assert.equal(result.url,result.uncompressedUrl);assert.equal(result.url,example.originalUrl);assert.equal(result.compressedPayloadLength,example.expected.compressedPayloadCharacters);
 const payload=new URL(result.compressedUrl).searchParams.get('p'),query=new URLSearchParams(codec.decompressFromEncodedURIComponent(payload));assert.equal(query.get('audio'),example.metadata.audioUrl);assert.equal(query.get('start'),String(example.metadata.startSeconds));assert.equal(query.get('end'),String(example.metadata.endSeconds));assert.equal(query.get('episodeUrl'),example.metadata.episodeUrl);
});
