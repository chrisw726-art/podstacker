const {test}=require("node:test"),assert=require("node:assert/strict"),load=require("./load-typescript.cjs");
const api=load("src/lib/downloadPresentation.ts");
const base={episodeId:"p:e",podcastId:"p",episodeTitle:"Episode",status:"done",audioUrl:"audio",progress:1,downloadedAt:123};
test("download metadata uses publication date and total duration, retaining record/cache/player identity",()=>{
 const original={...base,pubDate:"2026-01-29T12:00:00Z",durationSeconds:5040};
 const cached=[{id:"p:e",podcastId:"p",pubDate:"2025-01-01",durationSeconds:999}];
 const result=api.getDownloadedEpisodeMetadata(original,cached,{episodeId:"p:e",podcastId:"p",durationSeconds:777,pubDate:"2024-01-01"});
 assert.equal(result.pubDate,original.pubDate);assert.equal(result.durationSeconds,5040);
 assert.ok(api.formatEpisodeDateAndDuration(result.pubDate,result.durationSeconds).includes("1 hr 24 min"));
 assert.equal(original.downloadedAt,123);assert.equal(cached[0].durationSeconds,999);
});
test("legacy downloads resolve actual cached publication and duration without rewriting old records",()=>{
 const old={...base};
 const resolved=api.getDownloadedEpisodeMetadata(old,[{id:"p:e",podcastId:"p",pubDate:"2026-01-29",duration:"01:24:00"}]);
 assert.equal(resolved.pubDate,"2026-01-29");assert.equal(resolved.durationSeconds,5040);
 assert.equal(old.pubDate,undefined);assert.equal(old.durationSeconds,undefined);
 const wrong=api.getDownloadedEpisodeMetadata(old,[{id:"p:e",podcastId:"other",pubDate:"2026-01-29",durationSeconds:99}],{episodeId:"other",podcastId:"p",durationSeconds:120,pubDate:"2026-02-01"});
 assert.deepEqual(wrong,{pubDate:undefined,durationSeconds:undefined});
 assert.equal(api.formatEpisodeDateAndDuration(wrong.pubDate,wrong.durationSeconds),"");
});
test("known full player duration and persisted full duration are fallbacks, never downloadedAt or position",()=>{
 assert.equal(api.getDownloadedEpisodeMetadata(base,[],{episodeId:"p:e",podcastId:"p",durationSeconds:5040}).durationSeconds,5040);
 assert.equal(api.getDownloadedEpisodeMetadata(base,[],undefined,5040).durationSeconds,5040);
 assert.equal(api.getDownloadedEpisodeMetadata(base).pubDate,undefined);
 assert.equal(api.formatEpisodeDateAndDuration(undefined,5040),"1 hr 24 min");
 assert.equal(api.formatEpisodeDateAndDuration(undefined,0),"");
 for(const raw of ["", "unknown","01:99:10",-1,Infinity])assert.equal(api.parseEpisodeDuration(raw),undefined);
 assert.equal(api.parseEpisodeDuration("01:24:00"),5040);assert.equal(api.parseEpisodeDuration("84:00"),5040);assert.equal(api.parseEpisodeDuration("5040"),5040);
});
test("RSS parsing captures actual durations while preserving GUID identities and enclosure URLs",async()=>{
 const original=global.fetch;
 const xml='<rss xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><item><title>Known</title><guid isPermaLink="false">stable-guid</guid><pubDate>Thu, 29 Jan 2026 12:00:00 GMT</pubDate><enclosure url="https://audio/known.mp3"/><itunes:duration>01:24:00</itunes:duration></item><item><title>Missing</title><guid>second-guid</guid><enclosure url="https://audio/missing.mp3"/></item><item><title>Invalid</title><guid>third-guid</guid><enclosure url="https://audio/invalid.mp3"/><itunes:duration>unknown</itunes:duration></item></channel></rss>';
 global.fetch=async()=>({ok:true,text:async()=>xml});
 try {
  const {fetchEpisodesFromFeed}=load("src/lib/rss.ts");const episodes=await fetchEpisodesFromFeed("p","feed");
  assert.equal(episodes[0].id,"p:stable-guid");assert.equal(episodes[0].audioUrl,"https://audio/known.mp3");assert.equal(episodes[0].durationSeconds,5040);assert.equal(episodes[0].duration,"01:24:00");
  assert.equal(episodes[1].durationSeconds,undefined);assert.equal(episodes[2].durationSeconds,undefined);
 }finally{global.fetch=original;}
});
