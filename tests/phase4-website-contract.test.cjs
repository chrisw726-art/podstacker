const {test}=require('node:test'),assert=require('node:assert/strict'),load=require('./load-typescript.cjs');
const lz=require('lz-string'),expoUrl=require('whatwg-url-without-unicode'),api=load('src/lib/pinSharing.ts');
const nativeUrl={URL:global.URL,URLSearchParams:global.URLSearchParams};
const goldenQuery='audio=https%3A%2F%2Fcdn.example.org%2Fpodcast%2Fepisode.mp3&title=PodStacker+Phase+4+compatibility+check&podcast=Synthetic+Public+Podcast&episode=Compressed+query+string+contract&start=42.125&end=67.875&artwork=https%3A%2F%2Fimages.example.org%2Fpodcast.jpg&episodeUrl=https%3A%2F%2Fpublisher.example.org%2Fepisode';
// Golden URI-component payload accepted by the deployed public /player and OG
// metadata handler on 2026-12-03 using synthetic data, not a private saved Pin.
const goldenPayload='IYVwJglg9gvAFgFwQBwM4FIDMBBdAmAMXwIGMwA7AOgFMAPYAW2QBtrKoAnAc2OSjBLBUCYtWQRU-Nk0wAyBBASsYABX4BlBMBIBrahwDUKuEOoGALAZJQmwBQCMIzRQE8rcartl8BQhDHUXcgQPBRIjEHtncLVfYVkxCSkYAGEbZA5qVFRqMAMARxB9N2EOCHIuKyhgjm0EWWFgDn9zPEoARjwAVgTyMBgANgB2SgAOIZ6mhAB3Th14JDQsXEJiCAZgLiyaeiZWdm5efkFhSgArZC4E8UkwagBVDmYFlAwcYl5I51QPDh3GFhsTg8QiJW7UIA';
function websiteParameters(url){
 const outer=new URL(url).searchParams,p=outer.get('p');
 if(p===null)return outer;
 if(!p||p.length>4096||!/^[A-Za-z0-9+ $-]+$/.test(p))return new URLSearchParams();
 try{const query=lz.decompressFromEncodedURIComponent(p);return query&&query.length<=16384?new URLSearchParams(query):new URLSearchParams();}catch{return new URLSearchParams();}
}
function using(implementation,fn){const previous={URL:global.URL,URLSearchParams:global.URLSearchParams};global.URL=implementation.URL;global.URLSearchParams=implementation.URLSearchParams;try{return fn();}finally{global.URL=previous.URL;global.URLSearchParams=previous.URLSearchParams;}}
function metadata(){return{audioUrl:'https://cdn.example.org/podcast/episode.mp3',title:'PodStacker Phase 4 compatibility check',podcast:'Synthetic Public Podcast',episode:'Compressed query string contract',startSeconds:42.125,endSeconds:67.875,artworkUrl:'https://images.example.org/podcast.jpg',episodeUrl:'https://publisher.example.org/episode'};}
for(const[name,implementation]of[['Node URL',nativeUrl],['installed Expo Android URL',expoUrl]]){
 const run=(title,fn)=>test(name+': '+title,()=>using(implementation,fn));
 run('version1.5.0 golden payload matches the independently accepted deployed website vector',()=>{
  assert.equal(require('lz-string/package.json').version,'1.5.0');assert.equal(lz.compressToEncodedURIComponent(goldenQuery),goldenPayload);assert.equal(lz.decompressFromEncodedURIComponent(goldenPayload),goldenQuery);
  const url=new URL('https://podstacker.app/player');url.searchParams.set('p',goldenPayload);const query=websiteParameters(url.href);assert.equal(query.get('title'),metadata().title);assert.equal(query.get('start'),'42.125');assert.equal(query.get('end'),'67.875');assert.equal(query.get('audio'),metadata().audioUrl);
 });
 run('app output is accepted by the actual website query contract in either selected format',()=>{
  for(const value of [metadata(),{...metadata(),title:'Repeated topic '.repeat(30),episode:'Repeated topic '.repeat(15)},{...metadata(),title:'日本語 🎧 & punctuation + / =',podcast:'Français — Deutsche Nachrichten'}]){
   const links=api.buildPinShareLinks(value),query=websiteParameters(links.url);for(const[key,expected]of Object.entries({audio:value.audioUrl,title:value.title.trim(),podcast:value.podcast,episode:value.episode.trim(),start:String(value.startSeconds),end:String(value.endSeconds),artwork:value.artworkUrl,episodeUrl:value.episodeUrl}))assert.equal(query.get(key),expected);
   assert.equal(query.has('note'),false);assert.equal(query.has('feedUrl'),false);
   if(links.format==='compressed'){const decoded=lz.decompressFromEncodedURIComponent(new URL(links.url).searchParams.get('p'));assert.ok(decoded.startsWith('audio='));assert.ok(!decoded.startsWith('{'));assert.ok(decoded.length<=16384);}
  }
 });
 run('literal plus signs survive exactly one outer URI encoding and website parsing',()=>{
  let payload,query;
  for(let index=0;index<500;index++){query=new URLSearchParams({audio:'https://cdn.example.org/'+index+'.mp3',title:'Plus sign fixture '+index+' 😀',podcast:'A public show',episode:'Unicode + percent % punctuation',start:'0.125',end:'10.875'}).toString();payload=lz.compressToEncodedURIComponent(query);if(payload.includes('+'))break;}
  assert.ok(payload.includes('+'));const url=new URL('https://podstacker.app/player');url.searchParams.set('p',payload);assert.ok(url.href.includes('%2B'));assert.ok(!url.href.includes('%252B'));assert.equal(new URL(url.href).searchParams.get('p'),payload);assert.equal(lz.decompressFromEncodedURIComponent(new URL(url.href).searchParams.get('p')),query);assert.equal(websiteParameters(url.href).get('end'),'10.875');
 });
 run('documented website limits apply to decoded p and decompressed query rather than the encoded outer URL',()=>{
  const accepted=goldenPayload+'A'.repeat(4096-goldenPayload.length);assert.equal(accepted.length,4096);assert.equal(lz.decompressFromEncodedURIComponent(accepted),goldenQuery);const url=new URL('https://podstacker.app/player');url.searchParams.set('p',accepted);assert.equal(websiteParameters(url.href).get('audio'),metadata().audioUrl);url.searchParams.set('p',accepted+'A');assert.equal([...websiteParameters(url.href)].length,0);
  for(const length of[16384,16385]){const query='audio=https%3A%2F%2Fcdn.example.org%2Fe.mp3&title='+'A'.repeat(length-'audio=https%3A%2F%2Fcdn.example.org%2Fe.mp3&title='.length);assert.equal(query.length,length);const payload=lz.compressToEncodedURIComponent(query);assert.ok(payload.length<4096);url.searchParams.set('p',payload);assert.equal(websiteParameters(url.href).has('audio'),length===16384);}
 });
}
