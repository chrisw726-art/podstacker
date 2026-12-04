const {test}=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {create,act}=require('react-test-renderer');
const load=require('./load-typescript.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;
const flush=()=>new Promise(setImmediate);
const clone=value=>JSON.parse(JSON.stringify(value));
function fixture(initial,legacy='rightThumb') {
 const key='podstacker.player.customization.v1';
 const data={library:{keep:'library'},downloads:{keep:'audio'},pins:{keep:'clip'},countries:['DE'],settings:{playerLayout:legacy,theme:'teal'}};
 if(initial!==undefined)data[key]=clone(initial);
 const writes=[];let reject=false;
 const api=load('src/state/playerCustomization.ts',{
  '../lib/storage':{readJson:async(k,f)=>data[k]===undefined?f:clone(data[k]),writeJson:async(k,v)=>{await flush();if(reject){reject=false;throw Error('disk full');}writes.push(k);data[k]=clone(v);}},
  './settings':{getSettings:async()=>data.settings},
 });
 return {api,data,writes,key,failNext(){reject=true;}};
}
test('new customization reads the old layout without migration and preserves every other key',async()=>{
 const f=fixture();const before=clone(f.data);
 const saved=await f.api.getPlayerCustomization();
 assert.equal(saved.portraitLayout,'rightThumb');assert.equal(saved.portraitArtworkSize,'large');
 assert.equal(saved.landscapeEnabled,true);assert.equal(saved.landscapeLayout,'grandTouring');assert.equal(saved.portraitVisualizer,'waveform');
 assert.deepEqual(f.writes,[]);assert.deepEqual(f.data,before);assert.ok(Object.isFrozen(saved));
 assert.equal(f.api.getPlayerCustomizationSnapshot(),saved);assert.equal(await f.api.getPlayerCustomization(),saved);
});
test('partial or malformed customization restores safe defaults and retains explicit false settings',async()=>{
 const f=fixture({portraitLayout:'bad',portraitArtworkSize:'giant',portraitVisualizer:'real microphone',portraitAnimations:false,landscapeEnabled:false,landscapeLayout:'bad'});
 const p=await f.api.getPlayerCustomization();assert.equal(p.portraitLayout,'standard');assert.equal(p.portraitArtworkSize,'large');
 assert.equal(p.portraitVisualizer,'waveform');assert.equal(p.portraitAnimations,false);assert.equal(p.landscapeEnabled,false);assert.equal(p.landscapeLayout,'grandTouring');assert.deepEqual(f.writes,[]);
});
test('rapid portrait and landscape updates serialize and survive reload without touching existing settings',async()=>{
 const f=fixture();const existing=clone(f.data);
 await Promise.all([f.api.updatePlayerCustomization({portraitLayout:'leftThumb'}),f.api.updatePlayerCustomization({landscapeLayout:'pinCommand'}),f.api.updatePlayerCustomization({portraitArtworkSize:'medium',landscapeAnimations:false})]);
 const p=await f.api.getPlayerCustomization();assert.equal(p.portraitLayout,'leftThumb');assert.equal(p.landscapeLayout,'pinCommand');assert.equal(p.portraitArtworkSize,'medium');assert.equal(p.landscapeAnimations,false);
 assert.ok(f.writes.every(k=>k===f.key));for(const [key,value]of Object.entries(existing))assert.deepEqual(f.data[key],value);
 const restarted=fixture(f.data[f.key]);assert.deepEqual(await restarted.api.getPlayerCustomization(),p);
});
test('portrait and landscape reset independently, and Reset All only changes player appearance',async()=>{
 const f=fixture();await f.api.updatePlayerCustomization({portraitLayout:'leftThumb',portraitAnimations:false,portraitVisualizer:'spectrum',landscapeLayout:'road',landscapeEnabled:false,landscapeArtworkSize:'small'});
 await f.api.resetPlayerCustomization('portrait');let p=await f.api.getPlayerCustomization();assert.equal(p.portraitLayout,'standard');assert.equal(p.portraitAnimations,true);assert.equal(p.landscapeLayout,'road');assert.equal(p.landscapeEnabled,false);
 await f.api.updatePlayerCustomization({portraitLayout:'rightThumb'});await f.api.resetPlayerCustomization('landscape');p=await f.api.getPlayerCustomization();assert.equal(p.landscapeLayout,'grandTouring');assert.equal(p.landscapeEnabled,true);assert.equal(p.portraitLayout,'rightThumb');
 await f.api.resetPlayerCustomization();assert.deepEqual(await f.api.getPlayerCustomization(),f.api.DEFAULT_PLAYER_CUSTOMIZATION);
 assert.deepEqual(f.data.library,{keep:'library'});assert.deepEqual(f.data.downloads,{keep:'audio'});assert.deepEqual(f.data.pins,{keep:'clip'});assert.equal(f.data.settings.theme,'teal');
});
test('failed persistence rolls back presentation and does not poison the next change',async()=>{
 const f=fixture();const previous=await f.api.getPlayerCustomization();let changes=0;const stop=f.api.subscribePlayerCustomization(()=>changes++);
 f.failNext();await assert.rejects(f.api.updatePlayerCustomization({portraitLayout:'leftThumb'}),/disk full/);assert.equal(f.api.getPlayerCustomizationSnapshot(),previous);
 await f.api.updatePlayerCustomization({portraitVisualizer:'off'});assert.equal((await f.api.getPlayerCustomization()).portraitVisualizer,'off');assert.equal(changes,3);
 stop();await f.api.updatePlayerCustomization({portraitAnimations:false});assert.equal(changes,3);
});
test('hook updates shared presentation state immediately without any playback API',async()=>{
 const f=fixture();const values=[];
 function Screen(){const p=f.api.usePlayerCustomization();values.push(p.portraitLayout);return React.createElement('Text',null,p.portraitLayout);}
 let r;try{await act(async()=>{r=create(React.createElement(Screen));await flush();});assert.equal(r.root.findByType('Text').children[0],'rightThumb');
 await act(async()=>f.api.updatePlayerCustomization({portraitLayout:'leftThumb'}));assert.equal(r.root.findByType('Text').children[0],'leftThumb');assert.ok(values.includes('rightThumb'));
 }finally{if(r)await act(async()=>r.unmount());}
});
