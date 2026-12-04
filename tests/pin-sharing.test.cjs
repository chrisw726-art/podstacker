const {test}=require('node:test'),assert=require('node:assert/strict'),load=require('./load-typescript.cjs');
const api=load('src/lib/pinSharing.ts');
const codec=require('lz-string');
function unpacked(value){const url=new URL(value),payload=url.searchParams.get('p');return{origin:url.origin,pathname:url.pathname,href:url.href,searchParams:payload===null?url.searchParams:new URLSearchParams(codec.decompressFromEncodedURIComponent(payload))};}
const nativeUrl={URL:global.URL,URLSearchParams:global.URLSearchParams};
const expoUrl=require('whatwg-url-without-unicode');
const base=()=>({title:'Test Pin',podcast:'The Podcast',episode:'An episode',audioUrl:'https://cdn.example.org/episode.mp3',startSeconds:4925.125,endSeconds:5202.75});
function using(implementation,fn){const previous={URL:global.URL,URLSearchParams:global.URLSearchParams};global.URL=implementation.URL;global.URLSearchParams=implementation.URLSearchParams;try{return fn();}finally{global.URL=previous.URL;global.URLSearchParams=previous.URLSearchParams;}}
function errorCode(fn,code){assert.throws(fn,error=>error instanceof api.PinShareError&&error.code===code);}
for(const [name,implementation] of [['Node URL',nativeUrl],['installed Expo Android URL',expoUrl]]){
 const run=(title,fn)=>test(name+': '+title,()=>using(implementation,fn));
 run('exact production endpoint and contract parameter names use original fractional seconds',()=>{
  const value=base(),url=unpacked(api.buildPinShareUrl(value));assert.equal(url.origin+url.pathname,'https://podstacker.app/player');
  assert.deepEqual([...url.searchParams.keys()],['audio','title','podcast','episode','start','end']);for(const field of ['title','podcast','episode'])assert.equal(url.searchParams.get(field),value[field]);assert.equal(url.searchParams.get('audio'),value.audioUrl);assert.equal(url.searchParams.get('start'),'4925.125');assert.equal(url.searchParams.get('end'),'5202.75');
 });
 run('encoding round trips Unicode, emoji, punctuation, ampersands and nested public tracking queries',()=>{
  const value={...base(),title:'日本語 🎙️ “Moments” & why? #1 + /',podcast:'Français — Schöne Grüße',episode:'A = B & C? 🏃',audioUrl:'https://dts.podtrac.com/redirect.mp3/feeds.soundcloud.com/stream/a.mp3?utm_source=PodStacker&redirect='+encodeURIComponent('https://cdn.example.org/a%20b.mp3?campaign=public&episode=4'),artworkUrl:'https://images.example.org/cover%20art.jpg?v=2',episodeUrl:'https://publisher.example.org/episode?id=4&campaign=public',feedUrl:'https://feeds.example.org/rss'};
  const url=unpacked(api.buildPinShareUrl(value));for(const field of ['title','podcast','episode'])assert.equal(url.searchParams.get(field),value[field]);assert.equal(url.searchParams.get('audio'),value.audioUrl);assert.equal(url.searchParams.get('artwork'),value.artworkUrl);assert.equal(url.searchParams.get('episodeUrl'),value.episodeUrl);assert.equal(url.searchParams.has('feedUrl'),false);
 });
 run('optional metadata is omitted without invented values or local independent audio',()=>{
  const value={...base(),independentAudio:{uri:'file:///private/device/clip.m4a',durationSeconds:277.625},note:'NEVER SHARE PRIVATE NOTES',positionSeconds:0};
  const link=api.buildPinShareUrl(value),url=unpacked(link);assert.equal(url.searchParams.get('start'),'4925.125');assert.equal(url.searchParams.get('audio'),value.audioUrl);assert.equal(url.searchParams.has('artwork'),false);assert.equal(url.searchParams.has('episodeUrl'),false);assert.ok(!link.includes('private')&&!link.includes('device')&&!link.includes('NEVER'));
 });
 run('invalid timestamps reject without coercing null, empty strings, booleans or saved playback position',()=>{
  for(const patch of [{startSeconds:NaN},{startSeconds:Infinity},{endSeconds:-Infinity},{startSeconds:-1},{startSeconds:null},{startSeconds:''},{startSeconds:'4925.125'},{startSeconds:true},{endSeconds:undefined},{endSeconds:4925.125},{endSeconds:4000}])errorCode(()=>api.buildPinShareUrl({...base(),...patch}),'INVALID_TIMESTAMPS');
  const zero=unpacked(api.buildPinShareUrl({...base(),startSeconds:-0,endSeconds:1}));assert.equal(zero.searchParams.get('start'),'0');
 });
 run('older incomplete Pins show useful safe errors rather than sharing local files or fabricating metadata',()=>{
  for(const audioUrl of ['',undefined,null])errorCode(()=>api.buildPinShareUrl({...base(),audioUrl}),'MISSING_AUDIO');
  for(const field of ['title','podcast','episode'])for(const bad of ['',undefined,null,'   '])errorCode(()=>api.buildPinShareUrl({...base(),[field]:bad}),'MISSING_METADATA');
  errorCode(()=>api.buildPinShareUrl({...base(),audioUrl:'file:///storage/emulated/0/pin.mp3'}),'UNSUPPORTED_URL');
 });
 run('HTTP is never silently rewritten, while public HTTP feed validation is explicitly allowed',()=>{
  const audio='http://dts.podtrac.com/redirect.mp3/feeds.soundcloud.com/stream/episode.mp3?utm_campaign=public';errorCode(()=>api.buildPinShareUrl({...base(),audioUrl:audio}),'HTTP_AUDIO');
  assert.equal(api.validatePublicRemoteUrl(audio,{allowHttp:true}).href,audio);
  const input={...base(),feedUrl:'http://feeds.example.org/rss'};assert.ok(api.buildPinShareUrl(input).startsWith(api.PIN_SHARE_ENDPOINT));
 });
 run('unsafe schemes, malformed URLs and control/backslash obfuscation are rejected',()=>{
  for(const audioUrl of ['file:///private/a.mp3','content://downloads/3','blob:https://publisher.example.org/123','data:audio/mp3;base64,AAAA','javascript:alert(1)','ftp://audio.example.org/a.mp3','//audio.example.org/a.mp3','not a URL','https://audio.example.org/a%0d%0aAuthorization:x','https://audio.example.org/a%2500.mp3','https://audio.example.org/a\\b.mp3',' https://audio.example.org/a.mp3','https://audio.example.org/%ZZ.mp3'])assert.throws(()=>api.buildPinShareUrl({...base(),audioUrl}),api.PinShareError);
 });
 run('private/local networks and host spelling bypasses are blocked on both URL engines',()=>{
  for(const host of ['localhost','localhost.','audio.local','home.arpa','podcast.internal','127.0.0.1','127.1','2130706433','0x7f000001','0177.0.0.1','10.2.3.4','172.16.1.1','172.31.255.2','192.168.1.1','169.254.1.2','100.64.1.2','0.0.0.0','192.0.2.1','198.18.0.1','198.51.100.1','203.0.113.1','224.0.0.1','[::1]','[::]','[fc00::1]','[fe80::1]','[::ffff:127.0.0.1]','[2001:db8::1]','[2002:7f00:1::1]','127.0.0.1.nip.io','192-168-1-1.sslip.io','ｌｏｃａｌｈｏｓｔ','１２７。０。０。１','local\u200bhost'])assert.throws(()=>api.validatePublicRemoteUrl('https://'+host+'/episode.mp3'),api.PinShareError,host);
  assert.equal(api.validatePublicRemoteUrl('https://8.8.8.8/episode.mp3').hostname,'8.8.8.8');assert.ok(api.validatePublicRemoteUrl('https://[2606:4700:4700::1111]/episode.mp3'));
 });
 run('credentials, signed private URLs, identifiers and private feed context are never exposed',()=>{
  const forbidden=['https://user:pass@audio.example.org/a.mp3','https://audio.example.org/a.mp3?token=SECRET','https://audio.example.org/a.mp3?access=SECRET','https://audio.example.org/a.mp3?accesscode=SECRET','https://audio.example.org/a.mp3?loginkey=SECRET','https://audio.example.org/a.mp3?access_token=SECRET','https://audio.example.org/a.mp3?auth_key=SECRET','https://audio.example.org/a.mp3?private_key=SECRET','https://audio.example.org/a.mp3?Bearer=SECRET','https://audio.example.org/a.mp3?X-Amz-Credential=SECRET','https://audio.example.org/a.mp3?Signature=SECRET','https://audio.example.org/a.mp3?Policy=SECRET','https://audio.example.org/a.mp3?Key-Pair-Id=SECRET','https://audio.example.org/a.mp3?device_id=MY_PHONE','https://audio.example.org/a.mp3?subscriber_id=ME','https://audio.example.org/a.mp3?api%5Fkey=SECRET','https://audio.example.org/a.mp3?%2561uth=SECRET','https://audio.example.org/private/abcd/a.mp3','https://audio.example.org/token-abcdefghijk/a.mp3','https://feeds.memberful.com/public-looking/audio.mp3','https://feeds.ｍｅｍｂｅｒｆｕｌ.com/audio.mp3','https://feeds.supercast.com./audio.mp3','https://audio.example.org/a.mp3#secret'];
  for(const audioUrl of forbidden){assert.throws(()=>api.buildPinShareUrl({...base(),audioUrl}),error=>error instanceof api.PinShareError&&!error.message.includes('SECRET')&&!error.message.includes('MY_PHONE'));}
  for(const feedUrl of ['https://feeds.example.org/rss?auth=SECRET','https://private:SECRET@feeds.example.org/rss','https://creator.supercast.com/unique/private-feed'])errorCode(()=>api.buildPinShareUrl({...base(),feedUrl}),'PRIVATE_SOURCE');
  assert.ok(api.buildPinShareUrl({...base(),feedUrl:'https://feeds.simplecast.com/aBcD1234'}));
 });
 run('nested query/path redirects cannot hide secrets or local destinations',()=>{
  const nested=['https://user:SECRET@audio.example.org/a.mp3','https://audio.example.org/a.mp3?token=SECRET','https://127.0.0.1/a.mp3','http://10.1.1.1/a.mp3','//localhost/a.mp3','file:///private/a.mp3','{"token":"SECRET"}','{"X-Amz-Signature":"SECRET"}','Authorization: Bearer SECRET'];
  for(const destination of nested)assert.throws(()=>api.buildPinShareUrl({...base(),audioUrl:'https://tracker.example.org/redirect?url='+encodeURIComponent(encodeURIComponent(destination))}),api.PinShareError);
  for(const payload of ['{"Authorization":"Bearer SECRET"}','{"X-Amz-Signature":"SECRET"}',"https://audio.example.org/a.mp3?token=SECRET","https://１２７。０。０。１/a.mp3"]){const encoded=Buffer.from(payload).toString("base64url");errorCode(()=>api.buildPinShareUrl({...base(),audioUrl:"https://tracker.example.org/redirect?config="+encoded}),"PRIVATE_SOURCE");}
  for(const rounds of [4,7]){let hidden='{"Authorization":"Bearer SECRET"}';for(let i=0;i<rounds;i++)hidden=Buffer.from(hidden).toString("base64url");errorCode(()=>api.buildPinShareUrl({...base(),audioUrl:"https://tracker.example.org/redirect?config="+hidden}),"PRIVATE_SOURCE");}
  for(const rounds of [7,12,24]){let concealed="https://audio.example.org/a.mp3?token=SECRET";for(let i=0;i<rounds;i++)concealed=encodeURIComponent(concealed);errorCode(()=>api.buildPinShareUrl({...base(),audioUrl:"https://tracker.example.org/redirect?url="+concealed}),"PRIVATE_SOURCE");}
  for(const audioUrl of ['https://tracker.example.org/a/'+encodeURIComponent('https://audio.example.org/a.mp3?auth=SECRET'),'https://dts.podtrac.com/redirect.mp3/localhost/a.mp3','https://dts.podtrac.com/redirect.mp3/10.1.1.1/a.mp3'])assert.throws(()=>api.buildPinShareUrl({...base(),audioUrl}),api.PinShareError);
 });
 run('optional included artwork/episode URLs receive the same privacy protection',()=>{
  for(const field of ['artworkUrl','episodeUrl'])for(const value of ['file:///private/cover.jpg','https://user:SECRET@images.example.org/cover.jpg','https://images.example.org/a?token=SECRET','https://127.0.0.1/cover.jpg'])assert.throws(()=>api.buildPinShareUrl({...base(),[field]:value}),api.PinShareError);
 });
 run('URL-only payload excludes notes and keeps all eight playback fields without additional text',()=>{
  const value={...base(),artworkUrl:'https://images.example.org/cover.jpg',episodeUrl:'https://publisher.example.org/episode',note:'MY_PRIVATE_NOTE',notes:'ANOTHER_PRIVATE_NOTE'},link=api.buildPinShareUrl(value),url=unpacked(link);
  assert.equal(link,link.trim());assert.ok(!/\s/.test(link));assert.equal(new URL(link).origin+new URL(link).pathname,api.PIN_SHARE_ENDPOINT);assert.deepEqual([...url.searchParams.keys()],['audio','title','podcast','episode','start','end','artwork','episodeUrl']);
  for(const [key,expected] of Object.entries({audio:value.audioUrl,title:value.title,podcast:value.podcast,episode:value.episode,start:String(value.startSeconds),end:String(value.endSeconds),artwork:value.artworkUrl,episodeUrl:value.episodeUrl}))assert.equal(url.searchParams.get(key),expected);assert.equal(url.searchParams.has('note'),false);assert.equal(url.searchParams.has('notes'),false);assert.ok(!url.searchParams.toString().includes('PRIVATE_NOTE'));
 });
 run('excessively long links reject without truncating publisher URLs or mutating Pins',()=>{
  const value={...base(),title:'x'.repeat(api.MAX_DECOMPRESSED_PIN_QUERY_LENGTH+1)},before=JSON.stringify(value);errorCode(()=>api.buildPinShareUrl(value),'URL_TOO_LONG');assert.equal(JSON.stringify(value),before);
  errorCode(()=>api.buildPinShareUrl({...base(),audioUrl:'https://audio.example.org/'+'x'.repeat(api.MAX_PIN_SHARE_URL_LENGTH)}),'URL_TOO_LONG');
 });
}

test('base64 credential inspection does not depend on browser atob existing on Hermes',()=>{
 const original=global.atob;try{global.atob=undefined;const token=Buffer.from('{"Authorization":"Bearer SECRET"}').toString('base64url');errorCode(()=>api.buildPinShareUrl({...base(),audioUrl:'https://tracker.example.org/audio?config='+token}),'PRIVATE_SOURCE');}finally{global.atob=original;}
});
