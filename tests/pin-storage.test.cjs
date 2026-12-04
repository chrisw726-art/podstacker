const {test}=require('node:test'),assert=require('node:assert/strict'),load=require('./load-typescript.cjs');
const clone=x=>JSON.parse(JSON.stringify(x)),flush=()=>new Promise(setImmediate);
const KEYS={PINS:'pins',DOWNLOADS:'downloads',PLAYBACK:'playback',LIBRARY:'library'};
const source='file:///app/podstacker/e.mp3',clipdir='file:///app/podstacker-pin-clips/';
const makePin=(id='pin',patch={})=>({id,podcastId:'p',episodeId:'e',positionSeconds:60,endSeconds:70,createdAt:1,title:'Moment',note:'Keep notes',podcastTitle:'Show',episodeTitle:'Episode',pubDate:'2026-01-01',customMetadata:{keep:true},...patch});
function fixture(options={}) {
 const data={pins:{p:[makePin()]},downloads:{e:{episodeId:'e',podcastId:'p',status:'done',episodeTitle:'Episode',audioUrl:'https://audio/e',progress:1,durationSeconds:600}},PIN_PLAYBACK:{pin:4},playback:{e:{positionSeconds:123,durationSeconds:600}},library:{p:{id:'p',title:'Show'}},...clone(options.data||{})};
 const events=[],files=new Map([[source,{size:12000000,duration:600}]]),settings={autoDeleteListenedDownloads:true,pinStorageMode:'ask',...options.settings};
 let writesFail=options.failPinWrite,extracts=0,free=options.free??1e9,hold=null;
 const storage={KEYS,async readJson(key,fallback){return clone(data[key]??fallback);},async readJsonStrict(key,fallback){if(options.corruptKey===key)throw Error('corrupt saved data');return clone(data[key]??fallback);},async writeJson(key,value){events.push(['write',key]);if(key==='pins'&&writesFail){writesFail=false;throw Error('storage write failed');}data[key]=clone(value);}};
 const fs={documentDirectory:'file:///app/',async getInfoAsync(uri){const file=files.get(uri);return file?{exists:true,isDirectory:false,size:file.size}:{exists:uri.endsWith('/'),isDirectory:uri.endsWith('/')};},async makeDirectoryAsync(){},async getFreeDiskStorageAsync(){if(options.onFree)await options.onFree();return free;},async deleteAsync(uri){events.push(['delete',uri]);if(options.deleteFails&&uri===source)throw Error('file busy');files.delete(uri);},async moveAsync({from,to}){if(!files.has(from))throw Error('missing temporary clip');files.set(to,files.get(from));files.delete(from);},createDownloadResumable(){throw Error('Unexpected network request');}};
 const pins=load('src/state/pinStore.ts',{'expo-file-system/legacy':fs,'../lib/storage':storage});
 const downloads=load('src/state/downloads.ts',{'expo-file-system/legacy':fs,'../lib/storage':storage,'./pinStore':pins,'../lib/downloadTransport':load('src/lib/downloadTransport.ts')});
 const processor={async extract({outputUri,startMs,endMs}){extracts++;events.push(['extract',extracts]);if(options.extractFails===extracts)throw Error('unsupported audio');if(options.holdExtraction)await new Promise(resolve=>{hold=resolve;});files.set(outputUri,{size:100000,duration:(endMs-startMs)/1000});return{uri:outputUri};},async inspect({uri}){const file=files.get(uri);if(!file)throw Error('missing clip');return{durationMs:file.duration*1000+(options.badDuration?1000:0),sizeBytes:file.size,decodable:!options.undecodable};},async cancel(){hold?.();}};
 const clips=load('src/lib/pinStorage.ts',{'expo-file-system/legacy':fs,'expo-modules-core':{requireOptionalNativeModule:()=>options.unsupported?null:processor},'../state/pinStore':pins,'../state/downloads':downloads,'./storage':storage});
 const runtime={controller:{async releaseDownloadedSources(ids){events.push(['release',ids]);if(options.onRelease)await options.onRelease({pins,clips,data});}}};
 const deletion=load('src/lib/episodeDeletion.ts',{'expo-file-system/legacy':fs,'../state/pinStore':pins,'../state/downloads':downloads,'../state/settings':{getSettings:async()=>settings},'../state/playerRuntime':{getPlayerRuntime:()=>runtime},'./pinStorage':clips});
 return{data,files,events,pins,downloads,clips,deletion,settings,async ready(){await downloads.ensureDownloadsReady();},setFree(x){free=x;},get extracts(){return extracts;},finish(){hold?.();}};
}
test('conversion retains IDs, order, all snapshots, notes, progress and original timestamps',async()=>{
 const f=fixture({data:{pins:{p:[makePin('first'),makePin('second',{positionSeconds:100,endSeconds:120})]}}});await f.ready();const before=clone(f.data);
 await f.clips.convertPinsToIndependent(['first','second']);
 assert.deepEqual(f.data.pins.p.map(p=>p.id),['first','second']);
 for(let i=0;i<2;i++){const {independentAudio,...pin}=f.data.pins.p[i];assert.deepEqual(pin,before.pins.p[i]);assert.ok(f.files.has(independentAudio.uri));assert.equal(independentAudio.durationSeconds,i?20:10);}
 for(const key of ['library','playback','PIN_PLAYBACK'])assert.deepEqual(f.data[key],before[key]);
 assert.ok(f.files.has(source));assert.equal(f.extracts,2);assert.deepEqual(f.data['podstacker.pinConversions.v1'],{});
});
test('Save Clips deletes original only after every verified durable Pin commit',async()=>{
 const f=fixture({data:{pins:{p:[makePin('first'),makePin('second')]}}});await f.ready();
 const plan=await f.deletion.inspectEpisodeDeletion(['e']);assert.equal(plan.dependentPins.length,2);
 await f.deletion.executeEpisodeDeletion(plan,'saveClips');
 assert.equal(f.files.has(source),false);assert.deepEqual(f.downloads.getAllDownloads(),{});assert.equal(f.data.pins.p.length,2);
 const deletion=f.events.findIndex(e=>e[0]==='delete'&&e[1]===source),extract=f.events.findLastIndex(e=>e[0]==='extract');
 assert.ok(deletion>extract);assert.ok(f.events.slice(extract,deletion).some(e=>e[0]==='write'&&e[1]==='pins'));
 assert.equal((await f.clips.resolvePinSource(f.data.pins.p[0])).status,'independent');
});
for(const [name,options] of [['unsupported format',{extractFails:1}],['second extraction failure',{extractFails:2,data:{pins:{p:[makePin('first'),makePin('second')]}}}],['low storage',{free:100}],['undecodable output',{undecodable:true}],['incorrect duration',{badDuration:true}],['failed durable commit',{failPinWrite:true}],['unavailable native module',{unsupported:true}]]) {
 test(name+' retains original audio and every Pin without independent partial commits',async()=>{const f=fixture(options);await f.ready();const before=clone(f.data.pins);const plan=await f.deletion.inspectEpisodeDeletion(['e']);await assert.rejects(f.deletion.executeEpisodeDeletion(plan,'saveClips'));assert.ok(f.files.has(source));assert.ok(f.downloads.getDownload('e'));assert.deepEqual(f.data.pins,before);assert.equal([...f.files.keys()].filter(uri=>uri.startsWith(clipdir)).length,0);});
}
test('cancelling extraction leaves original, Pins and progress intact',async()=>{
 const f=fixture({holdExtraction:true});await f.ready();const before=clone(f.data.pins),pending=f.clips.convertPinsToIndependent(['pin']);
 while(!f.extracts)await flush();f.clips.cancelPinConversion();await assert.rejects(pending,/cancel/);assert.ok(f.files.has(source));assert.deepEqual(f.data.pins,before);assert.deepEqual(f.data.PIN_PLAYBACK,{pin:4});
});
test('repeated conversion clicks cannot duplicate operations and retry is idempotent',async()=>{
 const f=fixture({holdExtraction:true});await f.ready();const first=f.clips.convertPinsToIndependent(['pin']);while(!f.extracts)await flush();
 await assert.rejects(f.clips.convertPinsToIndependent(['pin']),/already/);f.finish();await first;await f.clips.convertPinsToIndependent(['pin']);assert.equal(f.extracts,1);assert.equal(f.data.pins.p.length,1);
});
test('raw individual and bulk deletion cannot bypass dependent Pin protection',async()=>{
 const f=fixture();await f.ready();await assert.rejects(f.downloads.deleteDownload('e'),/Pins/);await assert.rejects(f.downloads.clearAllDownloads(),/Pins/);assert.ok(f.files.has(source));assert.equal(f.data.pins.p[0].id,'pin');
});
test('archive and restore keep same URI, audio, progress and Pin metadata while excluding normal Downloads',async()=>{
 const f=fixture();await f.ready();const before=clone(f.data.pins),uri=f.downloads.getPlaybackUri('e','');
 await f.deletion.executeEpisodeDeletion(await f.deletion.inspectEpisodeDeletion(['e']),'archive');
 assert.equal(f.downloads.getArchivedDownloads().length,1);assert.deepEqual(f.downloads.getAllDownloads(),{});assert.equal(f.downloads.getPlaybackUri('e',''),uri);assert.ok(f.files.has(uri));assert.deepEqual(f.data.pins,before);assert.equal((await f.clips.resolvePinSource(before.p[0])).status,'archived');
 await f.downloads.clearAllDownloads();assert.ok(f.files.has(uri));assert.equal(f.downloads.getArchivedDownloads().length,1);
 await f.downloads.restoreArchivedDownload('e');assert.ok(f.downloads.getAllDownloads().e);assert.equal(f.downloads.getArchivedDownloads().length,0);assert.deepEqual(f.data.playback.e,{positionSeconds:123,durationSeconds:600});
});
test('explicit destructive action deletes dependent Pins and retains valid independent Pins',async()=>{
 const f=fixture({data:{pins:{p:[makePin('dependent'),makePin('independent')]}}});await f.ready();await f.clips.convertPinsToIndependent(['independent']);const uri=f.data.pins.p[1].independentAudio.uri;
 await f.deletion.executeEpisodeDeletion(await f.deletion.inspectEpisodeDeletion(['e']),'delete');assert.deepEqual(f.data.pins.p.map(p=>p.id),['independent']);assert.ok(f.files.has(uri));assert.equal(f.files.has(source),false);
});
test('a Pin converted after confirmation is retained by destructive deletion',async()=>{
 const f=fixture({onRelease:async({clips})=>clips.convertPinsToIndependent(['pin'])});await f.ready();const plan=await f.deletion.inspectEpisodeDeletion(['e']);await f.deletion.executeEpisodeDeletion(plan,'delete');assert.equal(f.data.pins.p[0].id,'pin');assert.ok(f.data.pins.p[0].independentAudio);assert.equal(f.files.has(source),false);
});
test('newly added dependent Pin invalidates an old confirmation without deleting anything',async()=>{
 const f=fixture();await f.ready();const plan=await f.deletion.inspectEpisodeDeletion(['e']);await f.pins.addPin('p',makePin('new'));await assert.rejects(f.deletion.executeEpisodeDeletion(plan,'delete'),/New Pins/);assert.ok(f.files.has(source));assert.equal(f.data.pins.p.length,2);
});
test('auto-delete retains dependent reference Pins by default and never deletes archived audio',async()=>{
 const f=fixture();await f.ready();assert.equal(await f.deletion.shouldAutoDeleteEpisode('e'),false);await f.downloads.archiveDownload('e');assert.equal(await f.deletion.shouldAutoDeleteEpisode('e'),false);assert.ok(f.files.has(source));
});
test('auto-independent mode verifies Pins before permitting full-episode auto-delete, failure retains audio',async()=>{
 for(const fail of [false,true]){const f=fixture({extractFails:fail?1:undefined,settings:{pinStorageMode:'independent'}});await f.ready();assert.equal(await f.deletion.shouldAutoDeleteEpisode('e'),!fail);assert.ok(f.files.has(source));assert.equal(f.data.pins.p.length,1);}
});
test('missing source is recoverable and cannot be archived or extracted',async()=>{
 const f=fixture();await f.ready();f.files.delete(source);assert.equal((await f.clips.resolvePinSource(f.data.pins.p[0])).status,'missing');await assert.rejects(f.clips.convertPinsToIndependent(['pin']),/Download/);await assert.rejects(f.downloads.archiveDownload('e'),/missing/);assert.equal(f.data.pins.p[0].note,'Keep notes');
});
test('missing independent file falls back to original and can be safely regenerated',async()=>{
 const f=fixture();await f.ready();await f.clips.convertPinsToIndependent(['pin']);const old=f.data.pins.p[0].independentAudio.uri;f.files.delete(old);assert.equal((await f.clips.resolvePinSource(f.data.pins.p[0])).status,'reference');await f.clips.convertPinsToIndependent(['pin']);assert.notEqual(f.data.pins.p[0].independentAudio.uri,old);assert.ok(f.files.has(source));
});
test('restart recovery removes only unreferenced transaction files, preserving committed clips and source',async()=>{
 const kept=clipdir+'kept.m4a',partial=clipdir+'partial.pending.m4a',uncommitted=clipdir+'uncommitted.m4a';
 const f=fixture({data:{pins:{p:[makePin('pin',{independentAudio:{uri:kept,durationSeconds:10,sizeBytes:1000,createdAt:1}})]},'podstacker.pinConversions.v1':{op:{id:'op',entries:[{temporaryUri:partial,finalUri:uncommitted},{temporaryUri:partial,finalUri:kept}]}}}});await f.ready();for(const uri of [kept,partial,uncommitted])f.files.set(uri,{size:1000,duration:10});await f.clips.recoverPinStorage();assert.ok(f.files.has(kept));assert.ok(f.files.has(source));assert.equal(f.files.has(partial),false);assert.equal(f.files.has(uncommitted),false);assert.equal(f.data.pins.p.length,1);
});
test('corrupt conversion journal fails closed without reset or original audio deletion',async()=>{
 const f=fixture({corruptKey:'podstacker.pinConversions.v1',data:{'podstacker.pinConversions.v1':{keep:true}}});await f.ready();await assert.rejects(f.clips.convertPinsToIndependent(['pin']),/corrupt/);assert.ok(f.files.has(source));assert.deepEqual(f.data['podstacker.pinConversions.v1'],{keep:true});
});
test('storage totals count physical files once and keep archive separate',async()=>{
 const f=fixture({data:{pins:{p:[makePin('one'),makePin('two')]}}});await f.ready();await f.clips.convertPinsToIndependent(['one']);const uri=f.data.pins.p[0].independentAudio.uri;await f.pins.updatePin('p','two',{independentAudio:f.data.pins.p[0].independentAudio});await f.downloads.archiveDownload('e');const total=await f.clips.getAudioStorageSummary();assert.equal(total.downloadsBytes,0);assert.equal(total.archiveBytes,12000000);assert.equal(total.clipsBytes,100000);assert.equal(total.independentClips,1);assert.equal(total.archivedEpisodes,1);assert.equal(total.totalBytes,12100000);await f.pins.removePin('p','one');assert.ok(f.files.has(uri));await f.pins.removePin('p','two');assert.equal(f.files.has(uri),false);assert.ok(f.files.has(source));
});

test('cancel during deletion preflight is honored even before native conversion begins',async()=>{
 let blocked=false,finish,waiting=false;const f=fixture({onFree:()=>blocked?new Promise(resolve=>{waiting=true;finish=resolve;}):undefined});await f.ready();const plan=await f.deletion.inspectEpisodeDeletion(['e']);blocked=true;
 const operation=f.deletion.executeEpisodeDeletion(plan,'saveClips');while(!waiting)await flush();f.deletion.cancelEpisodeDeletion();finish();await assert.rejects(operation,/cancelled/);assert.ok(f.files.has(source));assert.equal(f.extracts,0);assert.equal(f.data.pins.p.length,1);
});
test('cancel after conversion but before final deletion check keeps original and saved clips',async()=>{
 let reads=0,finish,waiting=false;const f=fixture({onFree:()=>++reads===4?new Promise(resolve=>{waiting=true;finish=resolve;}):undefined});await f.ready();const plan=await f.deletion.inspectEpisodeDeletion(['e']);
 const operation=f.deletion.executeEpisodeDeletion(plan,'saveClips');while(!waiting)await flush();f.deletion.cancelEpisodeDeletion();finish();await assert.rejects(operation,/cancelled/);assert.ok(f.files.has(source));assert.ok(f.data.pins.p[0].independentAudio);assert.equal(f.data.pins.p[0].id,'pin');
});
test('valid independent playback is available even when Downloads index cannot initialize',async()=>{
 const uri=clipdir+'offline.m4a';const f=fixture({corruptKey:'downloads',data:{pins:{p:[makePin('pin',{independentAudio:{uri,durationSeconds:10,sizeBytes:1000,createdAt:1}})]}}});f.files.set(uri,{size:1000,duration:10});assert.equal((await f.clips.resolvePinSource(f.data.pins.p[0])).status,'independent');
});
test('audio storage includes existing audiobook files without writing audiobook data',async()=>{
 const f=fixture({data:{'podstacker.audiobooks.downloads.v1':{chapter:{chapter:{id:'book:chapter'}}}}});await f.ready();f.files.set('file:///app/podstacker-audiobooks/book%3Achapter.mp3',{size:200000,duration:20});const value=await f.clips.getAudioStorageSummary();assert.equal(value.audiobooksBytes,200000);assert.equal(value.totalBytes,12200000);assert.ok(!f.events.some(e=>e[0]==='write'&&e[1].includes('audiobooks')));
});

test('shared conversion progress publishes every clip and clears after completion or failure',async()=>{
 for(const fail of [false,true]){const f=fixture({extractFails:fail?1:undefined});await f.ready();const values=[],unsubscribe=f.clips.subscribePinConversion(()=>values.push(f.clips.getPinConversionState()));const task=f.clips.convertPinsToIndependent(['pin']);if(fail)await assert.rejects(task);else await task;unsubscribe();assert.equal(values[0].message,'Preparing clips…');assert.ok(values.some(x=>x?.message==='Saving clip 1 of 1…'));assert.equal(values.at(-1),null);assert.equal(f.clips.getPinConversionState(),null);}
});
