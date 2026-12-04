const {test}=require('node:test'),assert=require('node:assert/strict'),load=require('./load-typescript.cjs');
const policy=load('src/lib/pinSharing.ts'),clone=x=>JSON.parse(JSON.stringify(x));
const pin={id:'pin',podcastId:'p',episodeId:'e',positionSeconds:4925.25,endSeconds:5202.75,title:'A moment 😀',note:'PRIVATE NOTE',podcastTitle:'The show',episodeTitle:'The episode',audioUrl:'https://media.publisher.com/episode.mp3?utm_source=podcast',createdAt:1,podcastArtwork:'https://images.publisher.com/cover.jpg',feedUrl:'https://feeds.publisher.com/rss'};
function shareParams(value){const url=new URL(value),payload=url.searchParams.get('p');if(payload===null)return url.searchParams;const query=require('lz-string').decompressFromEncodedURIComponent(payload);assert.equal(typeof query,'string');return new URLSearchParams(query);}
const empty={library:{},episodes:{},downloads:{}};
function fixture(options={}){
 const values={library:options.library??{},episodes:options.episodes??{},downloads:options.downloads??{}};
 const saved=options.saved??{p:[pin]},reads=[],writes=[];
 const probe=load("src/lib/shareHttpsProbe.ts",{"expo/fetch":{fetch:(...args)=>global.fetch(...args)},"./pinSharing":policy});
 const api=load('src/lib/sharePinMetadata.ts',{'../state/pinStore':{getAllPins:async()=>{if(options.pinError)throw Error('private raw file:///secret');return clone(saved);}},'./storage':{KEYS:{LIBRARY:'library',EPISODES:'episodes',DOWNLOADS:'downloads'},readJsonStrict:async(key,fallback)=>{reads.push(key);if(options.corrupt?.includes(key))throw Error('corrupt '+key);return clone(values[key]??fallback);},writeJson:async(...args)=>writes.push(args)},'./pinSharing':policy,'./shareHttpsProbe':probe});
 return{api,reads,writes,values,saved};
}
test('independent Pins share original publisher and original fractional episode bounds, never local audio/notes',async()=>{
 const saved={...pin,independentAudio:{uri:'file:///app/podstacker-pin-clips/pin.m4a',durationSeconds:277.5,sizeBytes:5000,createdAt:2}};
 const f=fixture({saved:{p:[saved]}}),metadata=await f.api.preparePinShare(saved),url=new URL(policy.buildPinShareUrl(metadata));
 const params=shareParams(url.href);assert.equal(params.get('audio'),pin.audioUrl);assert.equal(params.get('start'),'4925.25');assert.equal(params.get('end'),'5202.75');assert.equal(params.has('note'),false);assert.equal(params.has('feedUrl'),false);assert.ok(!params.toString().includes(encodeURIComponent(saved.independentAudio.uri)));assert.ok(!url.href.includes('file'));assert.ok(!JSON.stringify(metadata).includes('PRIVATE NOTE'));assert.deepEqual(f.writes,[]);assert.deepEqual(f.saved.p[0],saved);
});
test('sharing survives original episode/download/Library deletion using only Pin snapshots',async()=>{
 const f=fixture();const metadata=await f.api.preparePinShare(pin);assert.equal(metadata.podcast,pin.podcastTitle);assert.equal(metadata.episode,pin.episodeTitle);assert.equal(metadata.audioUrl,pin.audioUrl);assert.deepEqual(f.values,empty);assert.deepEqual(f.writes,[]);
});
test('older Pins recover matching local metadata without writing, network or invented timestamps',async()=>{
 const older={id:'old',podcastId:'p',episodeId:'e',positionSeconds:10,endSeconds:18,title:'Old',note:'private',createdAt:1};
 const f=fixture({saved:{p:[older]},library:{p:{id:'p',title:'Cached show',feedUrl:'https://feeds.publisher.com/rss',artworkUrl:'https://images.publisher.com/cover.jpg'}},episodes:{p:[{id:'e',podcastId:'p',title:'Cached episode',audioUrl:'https://media.publisher.com/episode.mp3',episodeUrl:'https://publisher.com/episode'}]}});
 const metadata=await f.api.preparePinShare(older);assert.equal(metadata.podcast,'Cached show');assert.equal(metadata.episode,'Cached episode');assert.equal(metadata.episodeUrl,'https://publisher.com/episode');assert.equal(metadata.startSeconds,10);assert.deepEqual(f.writes,[]);
});
test('retained downloaded/archived metadata recovers older Pins after unsubscribe',async()=>{
 const older={...pin,audioUrl:undefined,podcastTitle:undefined,episodeTitle:undefined,feedUrl:undefined};const f=fixture({saved:{p:[older]},downloads:{e:{episodeId:'e',podcastId:'p',audioUrl:pin.audioUrl,podcastTitle:'Retained show',episodeTitle:'Retained episode',episodeUrl:'https://publisher.com/episode',podcastFeedUrl:pin.feedUrl,archivedAt:123}}});
 const m=await f.api.preparePinShare(older);assert.equal(m.podcast,'Retained show');assert.equal(m.episode,'Retained episode');assert.equal(m.episodeUrl,'https://publisher.com/episode');
});
test('cache recovery matches BOTH identities and cannot use a different podcast episode',()=>{
 const f=fixture(),older={...pin,audioUrl:undefined};assert.throws(()=>f.api.recoverPinShareMetadata(older,{...empty,episodes:{p:[{id:'e',podcastId:'other',audioUrl:'https://wrong.example.com/x.mp3'}]},downloads:{e:{episodeId:'e',podcastId:'other',audioUrl:'https://wrong.example.com/x.mp3'}}}),e=>e.code==='MISSING_AUDIO');
});
test('missing unsafe optional artwork/webpage is omitted, never credential-stripped or preview-loaded',()=>{
 const f=fixture(),m=f.api.recoverPinShareMetadata({...pin,podcastArtwork:'https://images.publisher.com/cover.jpg?token=PRIVATE',episodeImage:'file:///private.jpg',episodeUrl:'javascript:alert(1)'},empty);assert.equal(m.artworkUrl,undefined);assert.equal(m.episodeUrl,undefined);assert.ok(!policy.buildPinShareUrl(m).includes('PRIVATE'));
});
test('private feeds are rejected even with an ordinary public-looking enclosure before any HTTPS probe',async t=>{
 let calls=0;t.mock.method(global,'fetch',async()=>{calls++;throw Error('unexpected');});const p={...pin,feedUrl:'https://feeds.publisher.com/private?access_token=SECRET',audioUrl:'http://feeds.soundcloud.com/stream/episode.mp3'};const f=fixture({saved:{p:[p]}});await assert.rejects(f.api.preparePinShare(p),e=>e.code==='PRIVATE_SOURCE'&&!e.message.includes('SECRET'));assert.equal(calls,0);
});
test('unrecoverable original metadata/local-only audio/timestamps return safe actionable errors',async()=>{
 for(const [patch,code] of [[{audioUrl:undefined},'MISSING_AUDIO'],[{audioUrl:'file:///private/clip.mp3'},'MISSING_AUDIO'],[{endSeconds:undefined},'INVALID_TIMESTAMPS'],[{positionSeconds:-1},'INVALID_TIMESTAMPS'],[{endSeconds:pin.positionSeconds},'INVALID_TIMESTAMPS'],[{episodeTitle:undefined},'MISSING_METADATA']]){const p={...pin,...patch};const f=fixture({saved:{p:[p]}});await assert.rejects(f.api.preparePinShare(p),e=>e instanceof policy.PinShareError&&e.code===code&&!e.message.includes('/private/'));}
});
test('current saved title wins over stale selection; removed Pin and corrupt records fail without raw error disclosure',async()=>{
 const f=fixture({saved:{p:[{...pin,title:'Edited title'}]}});assert.equal((await f.api.preparePinShare(pin)).title,'Edited title');await assert.rejects(fixture({saved:{}}).api.preparePinShare(pin),e=>e.code==='MISSING_METADATA');await assert.rejects(fixture({pinError:true}).api.preparePinShare(pin),e=>e.code==='MISSING_METADATA'&&!e.message.includes('file:'));
});
test('complete Pin snapshots share despite unrelated corrupt caches without rewriting them',async()=>{
 const f=fixture({corrupt:['library','episodes','downloads']});assert.equal((await f.api.preparePinShare(pin)).audioUrl,pin.audioUrl);assert.deepEqual(f.writes,[]);
});
test('HTTPS sources preserve complete tracker URLs and do not make validation network requests',async t=>{
 let calls=0;t.mock.method(global,'fetch',async()=>{calls++;throw Error('unexpected');});const f=fixture();const url='https://dts.podtrac.com/redirect.mp3/media.publisher.com/episode.mp3?utm_source=keep';assert.equal(await f.api.resolveSecureShareAudioUrl(url),url);assert.equal(calls,0);
});
test('known HTTP tracker can upgrade only after secure audio HEAD proof, preserving every path and public query',async t=>{
 const requests=[];t.mock.method(global,'fetch',async(url,options)=>{requests.push({url,options});return{ok:true,status:200,url,headers:new Headers({'content-type':'audio/mpeg'})};});const f=fixture(),url='http://dts.podtrac.com/redirect.mp3/media.publisher.com/episode.mp3?utm_source=keep';const expected=url.replace('http:','https:');assert.equal(await f.api.resolveSecureShareAudioUrl(url),expected);assert.equal(await f.api.resolveSecureShareAudioUrl(url),expected);assert.equal(requests.length,1);assert.equal(requests[0].options.method,'HEAD');assert.equal(requests[0].options.credentials,'omit');assert.ok(requests[0].options.signal);
});
test('arbitrary HTTP hosts are never blindly rewritten or probed',async t=>{
 let calls=0;t.mock.method(global,'fetch',async()=>{calls++;throw Error('unexpected');});const f=fixture();await assert.rejects(f.api.resolveSecureShareAudioUrl('http://media.publisher.com/episode.mp3'),e=>e.code==='HTTP_AUDIO');assert.equal(calls,0);
});
test('failed/unauthorized/non-audio HTTPS probes reject rather than publishing an invented source',async t=>{
 for(const response of [{ok:false,status:405},{ok:false,status:403},{ok:true,status:200,type:'text/html'},{ok:true,status:200,type:undefined},{ok:true,status:200,type:'audio/mpeg',url:'http://media.publisher.com/x.mp3'}]){t.mock.method(global,'fetch',async()=>({...response,url:response.url??'https://media.publisher.com/x.mp3',headers:new Headers(response.type?{'content-type':response.type}:{})}));const f=fixture();await assert.rejects(f.api.resolveSecureShareAudioUrl('http://feeds.soundcloud.com/stream/x.mp3'),e=>e instanceof policy.PinShareError);t.mock.restoreAll();}
});
test('RSS publication link is captured without replacing enclosure audio or inventing missing links',async t=>{
 const xml='<rss><channel><item><title>Episode</title><guid>e</guid><link>https://publisher.com/episode</link><enclosure url="https://media.publisher.com/e.mp3"/><itunes:duration>01:02</itunes:duration></item><item><title>No webpage</title><guid>two</guid><enclosure url="https://media.publisher.com/two.mp3"/></item></channel></rss>';t.mock.method(global,'fetch',async()=>({ok:true,text:async()=>xml}));const rss=load('src/lib/rss.ts'),episodes=await rss.fetchEpisodesFromFeed('p','https://feeds.publisher.com/rss');assert.equal(episodes[0].episodeUrl,'https://publisher.com/episode');assert.equal(episodes[0].audioUrl,'https://media.publisher.com/e.mp3');assert.equal(episodes[0].durationSeconds,62);assert.equal(episodes[1].episodeUrl,undefined);
});

test('legacy decimal-string timestamps convert only to original seconds without mutating saved records',async()=>{
 const old={...pin,positionSeconds:'4925.25',endSeconds:'5202.75'};const f=fixture({saved:{p:[old]}});const m=await f.api.preparePinShare(old);assert.equal(m.startSeconds,4925.25);assert.equal(m.endSeconds,5202.75);assert.equal(f.saved.p[0].positionSeconds,'4925.25');assert.deepEqual(f.writes,[]);for(const value of [null,true,'',' ','0x10','12:30','Infinity'])assert.throws(()=>f.api.recoverPinShareMetadata({...pin,positionSeconds:value},empty),e=>e.code==='INVALID_TIMESTAMPS');
});
test('temporary signed CDN response URLs are never included in the verified stable tracker link',async t=>{
 t.mock.method(global,'fetch',async url=>url.includes('feeds.soundcloud.com')?({ok:false,status:302,url,headers:new Headers({location:'https://media.publisher.com/x.mp3?Signature=TEMP_PRIVATE&Expires=123'})}):({ok:true,status:200,url,headers:new Headers({'content-type':'audio/mpeg'})}));const f=fixture(),source='http://feeds.soundcloud.com/stream/public-track.mp3';const result=await f.api.resolveSecureShareAudioUrl(source);assert.equal(result,'https://feeds.soundcloud.com/stream/public-track.mp3');assert.ok(!result.includes('TEMP_PRIVATE'));
});

test('a public saved feed cannot mask private matching Library/download recovery provenance',async t=>{
 let requests=0;t.mock.method(global,'fetch',async()=>{requests++;throw Error('Unexpected request');});for(const context of [{library:{p:{id:'p',feedUrl:'https://private.publisher.com/rss?token=SECRET'}}},{downloads:{e:{episodeId:'e',podcastId:'p',podcastFeedUrl:'https://private.publisher.com/rss?auth=SECRET'}}}]){const f=fixture(context);await assert.rejects(f.api.preparePinShare(pin),e=>e.code==='PRIVATE_SOURCE'&&!e.message.includes('SECRET'));}assert.equal(requests,0);
});
test('valid-JSON malformed caches do not prevent sharing a complete self-describing Pin or rewrite data',async()=>{
 for(const values of [{library:null,episodes:{p:{}},downloads:[]},{library:[],episodes:{p:[null]},downloads:{e:null}}]){const f=fixture(values);assert.equal((await f.api.preparePinShare(pin)).audioUrl,pin.audioUrl);assert.deepEqual(f.writes,[]);}
});
test('RSS webpage recovery excludes self/enclosure XML links and selects a real alternate HTML page',async t=>{
 const xml='<rss><channel><item><title>Episode</title><guid>e</guid><link rel="self" href="https://feeds.publisher.com/episode.xml"/><link rel="enclosure" href="https://media.publisher.com/x.mp3"/><link rel="alternate" type="text/html" href="https://publisher.com/episode"/><enclosure url="https://media.publisher.com/e.mp3"/></item></channel></rss>';t.mock.method(global,'fetch',async()=>({ok:true,text:async()=>xml}));const rss=load('src/lib/rss.ts'),episodes=await rss.fetchEpisodesFromFeed('p','https://feeds.publisher.com/rss');assert.equal(episodes[0].episodeUrl,'https://publisher.com/episode');assert.equal(episodes[0].audioUrl,'https://media.publisher.com/e.mp3');
});


test('Fix1 exact user-pasted public metadata produces the same shorter original for snapshot and cached legacy Pins',async()=>{
 const example=require('./fixtures/pin-sharing-public-peptide-user-link.json'),m=example.metadata;
 const saved={id:'public-example',podcastId:'peptides',episodeId:'public-episode',title:m.title,positionSeconds:m.startSeconds,endSeconds:m.endSeconds,createdAt:1,podcastTitle:m.podcast,episodeTitle:m.episode,audioUrl:m.audioUrl,podcastArtwork:m.artworkUrl,episodeUrl:m.episodeUrl,note:'PRIVATE_NOTE_MUST_NOT_SHARE',independentAudio:{uri:'file:///private/clip.m4a',durationSeconds:m.endSeconds-m.startSeconds,sizeBytes:1000,createdAt:1}};
 const current=fixture({saved:{peptides:[saved]}}),snapshot=await current.api.preparePinShare(saved);
 const legacy={...saved,podcastTitle:undefined,episodeTitle:undefined,audioUrl:undefined,podcastArtwork:undefined,episodeUrl:undefined};
 const older=fixture({saved:{peptides:[legacy]},library:{peptides:{id:'peptides',title:m.podcast,artworkUrl:m.artworkUrl}},episodes:{peptides:[{id:'public-episode',podcastId:'peptides',title:m.episode,audioUrl:m.audioUrl,episodeUrl:m.episodeUrl}]}}),recovered=await older.api.preparePinShare(legacy);
 assert.deepEqual(recovered,snapshot);const left=policy.buildPinShareLinks(snapshot),right=policy.buildPinShareLinks(recovered);assert.deepEqual(left,right);assert.equal(left.uncompressedUrl.length,591);assert.equal(left.compressedUrl.length,641);assert.equal(left.fallbackReason,'not-shorter');assert.equal(left.url,left.uncompressedUrl);assert.deepEqual(current.writes,[]);assert.deepEqual(older.writes,[]);assert.ok(!JSON.stringify(snapshot).includes('PRIVATE_NOTE'));assert.ok(!JSON.stringify(snapshot).includes('file:///'));
});
