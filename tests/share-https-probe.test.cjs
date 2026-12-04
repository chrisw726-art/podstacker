const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),load=require('./load-typescript.cjs');
const policy=load('src/lib/pinSharing.ts');
const candidate='https://feeds.soundcloud.com/stream/public.mp3';
function fixture(handler){const calls=[];const api=load('src/lib/shareHttpsProbe.ts',{'expo/fetch':{fetch:async(url,options)=>{calls.push({url,options});return handler(url,options,calls.length);}},'./pinSharing':policy});return{api,calls};}
function reply(url,status=200,headers={}){return{url,status,ok:status>=200&&status<300,headers:new Headers(headers),get body(){throw Error('Audio body must never be touched');},async text(){throw Error('No body reads');}};}

test('verified SDK54 native transport implements manual redirects and cookie omission, unlike global RN fetch',()=>{
 const native=fs.readFileSync('node_modules/expo/android/src/main/java/expo/modules/fetch/NativeRequest.kt','utf8');assert.ok(native.includes('CookieJar.NO_COOKIES'));assert.ok(native.includes('clientBuilder.followRedirects(false)'));assert.ok(native.includes('clientBuilder.followSslRedirects(false)'));assert.ok(native.includes('requestInit.redirect != NativeRequestRedirect.FOLLOW'));
 const js=fs.readFileSync('node_modules/expo/src/winter/fetch/fetch.ts','utf8');assert.ok(js.includes("redirect: init?.redirect ?? 'follow'"));
});
test('HEAD uses Expo manual transport, omits credentials and never supplies authorization or reads audio',async()=>{
 const f=fixture(url=>reply(url,200,{'content-type':'audio/mpeg; charset=binary'}));assert.equal(await f.api.verifySecureShareAudioHead(candidate),undefined);assert.equal(f.calls.length,1);const init=f.calls[0].options;assert.equal(init.method,'HEAD');assert.equal(init.redirect,'manual');assert.equal(init.credentials,'omit');assert.equal(init.headers,undefined);assert.ok(init.signal instanceof AbortSignal);
});
test('each public redirect is checked before requesting and signed CDN URL stays transport-only',async()=>{
 const final='https://cdn.publisher.org/audio.mp3?Signature=TRANSPORT_ONLY&Expires=123&Key-Pair-Id=TEMP';const f=fixture((url,options,index)=>index===1?reply(url,302,{location:final}):reply(url,200,{'content-type':'audio/mp4'}));const result=await f.api.verifySecureShareAudioHead(candidate);assert.equal(result,undefined);assert.equal(f.calls.length,2);assert.equal(f.calls[1].url,final);assert.ok(f.calls.every(c=>c.options.method==='HEAD'&&c.options.redirect==='manual'&&c.options.credentials==='omit'));
});
test('relative redirect Locations resolve without dropping query bytes or requesting GET',async()=>{
 const f=fixture((url,options,index)=>index===1?reply(url,307,{location:'../audio/public.mp3?tracking=keep'}):reply(url,200,{'content-type':'application/octet-stream'}));await f.api.verifySecureShareAudioHead(candidate);assert.equal(f.calls[1].url,'https://feeds.soundcloud.com/audio/public.mp3?tracking=keep');
});
test('private, credential-bearing, insecure or malformed redirect locations are never requested',async()=>{
 for(const location of ['https://127.0.0.1/private','https://10.0.0.1/private','https://[::1]/private','https://１２７。０。０。１/private','https://user:SECRET@cdn.publisher.org/audio.mp3','http://cdn.publisher.org/audio.mp3','file:///private/audio.mp3','content://private/audio','https://feeds.memberful.com/audio.mp3','https://cdn.publisher.org:9443/audio.mp3','https://cdn.publisher.org/a%0d%0aAuthorization:SECRET','https://cdn.publisher.org/a\\b']){
  const f=fixture(url=>reply(url,302,{location}));await assert.rejects(f.api.verifySecureShareAudioHead(candidate),e=>e instanceof policy.PinShareError&&!e.message.includes('SECRET'));assert.equal(f.calls.length,1,location);
 }
});
test('unsafe original source is rejected before any native request',async()=>{
 for(const source of ['https://cdn.publisher.org/a.mp3?token=PRIVATE','https://user:PRIVATE@cdn.publisher.org/a.mp3','https://localhost/a.mp3','http://feeds.soundcloud.com/stream/a.mp3']){const f=fixture(()=>{throw Error('unexpected')});await assert.rejects(f.api.verifySecureShareAudioHead(source),policy.PinShareError);assert.equal(f.calls.length,0);}
});
test('transport cannot silently auto-follow even when a mock returns a successful final response',async()=>{
 const f=fixture(()=>reply('https://cdn.publisher.org/escaped-manual.mp3',200,{'content-type':'audio/mpeg'}));await assert.rejects(f.api.verifySecureShareAudioHead(candidate),e=>e.code==='HTTP_AUDIO');assert.equal(f.calls.length,1);
});
test('redirect loops, missing Location and excessive chains fail within the explicit request bound',async()=>{
 const loop=fixture(url=>reply(url,302,{location:candidate}));await assert.rejects(loop.api.verifySecureShareAudioHead(candidate),e=>e.code==='HTTP_AUDIO');assert.equal(loop.calls.length,1);
 const missing=fixture(url=>reply(url,302));await assert.rejects(missing.api.verifySecureShareAudioHead(candidate),policy.PinShareError);assert.equal(missing.calls.length,1);
 const long=fixture((url,opts,count)=>reply(url,302,{location:'https://cdn.publisher.org/'+count+'.mp3'}));await assert.rejects(long.api.verifySecureShareAudioHead(candidate),e=>e.code==='HTTP_AUDIO');assert.equal(long.calls.length,long.api.MAX_SHARE_PROBE_REDIRECTS+1);
});
test('unauthorized, failed and non-audio responses never establish a compatibility proof',async()=>{
 for(const [status,type] of [[401,'audio/mpeg'],[403,'audio/mpeg'],[405,undefined],[500,'audio/mpeg'],[200,'text/html'],[200,undefined],[200,'application/json']]){const f=fixture(url=>reply(url,status,type?{'content-type':type}:{}));await assert.rejects(f.api.verifySecureShareAudioHead(candidate),policy.PinShareError);assert.equal(f.calls.length,1);}
});
test('one timeout covers the whole chain and native failures are sanitized',async t=>{
 const original=global.setTimeout;let delay; t.mock.method(global,'setTimeout',(fn,ms,...args)=>{if(ms===7000){delay=ms;return original(fn,1,...args);}return original(fn,ms,...args);});
 const f=fixture((url,options)=>new Promise((resolve,reject)=>{options.signal.addEventListener('abort',()=>reject(Error('raw https://user:SECRET@private')),{once:true});}));await assert.rejects(f.api.verifySecureShareAudioHead(candidate),e=>e.code==='HTTP_AUDIO'&&!e.message.includes('SECRET'));assert.equal(delay,7000);assert.equal(f.calls[0].options.signal.aborted,true);
});
