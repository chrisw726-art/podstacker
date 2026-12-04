const {test}=require("node:test");
const assert=require("node:assert/strict");
const load=require("./load-typescript.cjs");
const {getDownloadRequestUrl,validateDownloadResponse,getDownloadErrorMessage}=load("src/lib/downloadTransport.ts");

test("only verified HTTP audio hosts upgrade; tracker, path, signed query and unknown hosts stay intact",()=>{
 for(const host of ["dts.podtrac.com","feeds.soundcloud.com"]) {
  const tail="/redirect.mp3/audio%2Ffile.mp3?token=A%2Bb&next=http://keep.example#clip";
  assert.equal(getDownloadRequestUrl("http://"+host+tail),"https://"+host+tail);
 }
 for(const url of ["https://dts.podtrac.com/a?b=1","http://other.example/a","http://dts.podtrac.com.evil.example/a","http://dts.podtrac.com@evil.example/a","http://dts.podtrac.com:8080/a","file:///test/local.mp3"]) assert.equal(getDownloadRequestUrl(url),url);
 assert.equal(getDownloadRequestUrl("HTTP://FEEDS.SOUNDCLOUD.COM/A.mp3"),"https://FEEDS.SOUNDCLOUD.COM/A.mp3");
});
test("HTTP failures and HTML/JSON responses cannot become completed audio",()=>{
 for(const status of [301,403,404,429,500]) assert.throws(()=>validateDownloadResponse({uri:"file:///test.mp3",status}),new RegExp("HTTP "+status));
 for(const type of ["text/html; charset=utf-8","application/json","application/problem+json"]) assert.throws(()=>validateDownloadResponse({uri:"file:///test.mp3",status:200,headers:{"Content-Type":type}}),/INVALID_AUDIO_RESPONSE/);
 assert.throws(()=>validateDownloadResponse(undefined),/no file/);
 for(const type of ["audio/mpeg","audio/mp4","application/octet-stream"]) assert.doesNotThrow(()=>validateDownloadResponse({uri:"file:///test.mp3",status:200,headers:{"content-type":type}}));
});
test("download explanations distinguish HTTP, Android policy, storage, timeout and certificate errors without exposing URLs",()=>{
 for(const [raw,expected] of [["HTTP 403","HTTP 403"],["CLEARTEXT communication not permitted","Android blocks"],["ENOSPC: no space left","phone storage"],["SocketTimeoutException: Read timed out","took too long"],["SSL certificate problem","secure connection"],["INVALID_AUDIO_RESPONSE","web page"]]) assert.ok(getDownloadErrorMessage(new Error(raw)).includes(expected),raw);
 assert.equal(getDownloadErrorMessage(new Error("secret https://host/?token=private")),"Download interrupted. Check your connection and tap Retry.");
});
