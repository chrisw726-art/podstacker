const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const load = require("./load-typescript.cjs");
const patch = require("../plugins/withPodStackerAudio.cjs");

test("native extension is idempotent and rejects modified/unknown anchors", () => {
  const base = path.dirname(require.resolve("expo-audio/package.json"));
  for (const [file, transform] of [
    ["AudioRecords.kt", patch.patchAndroidRecords],
    ["AudioModule.kt", patch.patchAndroidModule],
    ["AudioPlayer.kt", patch.patchAndroidPlayer],
  ]) {
    const input = fs.readFileSync(path.join(base, "android/src/main/java/expo/modules/audio", file), "utf8");
    const once = transform(input);
    assert.equal(transform(once), once);
    assert.throws(() => transform("wrong version or changed source"), /anchor|locate/);
    assert.equal(transform("// unrelated prefix\n" + once), "// unrelated prefix\n" + once);
  }
});

function audioFixture(capability = 1) {
  let mode;
  const raw = {
    id: 41, podStackerMediaCommandsVersion: 1,
    listeners: new Map(), removedSubscriptions: 0, readyChanges: [], createCount: 0, playCount: 0, releaseCount: 0, removeCount: 0,
    setPodStackerRemoteReady(ready) { this.remoteReady=ready; this.readyChanges.push(ready); },
    podStackerClipBoundsVersion: capability,
    currentStatus: { isLoaded: true, playing: false, currentTime: 0, duration: 600, didJustFinish: false },
    remove() { this.removed = true; this.removeCount++; },
    release() { this.released = true; this.releaseCount++; },
    pause() { this.paused = true; },
    play() { this.playCount++; },
    replace(source) { this.source = source; },
    async seekTo(...args) { this.seekArgs = args; },
    addListener(name, listener) { this.listener=listener; this.listeners.set(name,listener); let live=true; return { remove:()=>{if(!live)return;live=false;this.removedSubscriptions++;if(this.listeners.get(name)===listener)this.listeners.delete(name);} }; },
    setActiveForLockScreen(...args) { this.lockScreen = args; },
    clearLockScreenControls() { this.cleared = true; },
  };
  const { audioFactory } = load("src/lib/audioEngine.ts", {
    "expo-audio": { createAudioPlayer(_source, options) { raw.options = options; raw.createCount++; return raw; }, async setAudioModeAsync(value) { mode = value; } },
    "react-native": { Platform: { OS: "android" } },
  });
  return { raw, audioFactory, mode: () => mode };
}

test("SDK54 mode enables background playback without recording or speaker routing changes", async () => {
  const f = audioFixture();
  await f.audioFactory.configure();
  assert.equal(f.mode().shouldPlayInBackground, true);
  assert.equal(f.mode().playsInSilentMode, true);
  assert.equal(f.mode().interruptionMode, "doNotMix");
  assert.equal(f.mode().allowsRecording, false);
});

test("Android PIN uses native bounds, relative seeks and same player's media controls", async () => {
  const f = audioFixture();
  const pin = { title: "Pin", podcastTitle: "Podcast" };
  const audio = f.audioFactory.create("file:///existing.mp3", { start: 30, end: 40, pin });
  audio.load();
  assert.deepEqual(f.raw.source, { uri: "file:///existing.mp3", clipStartSeconds: 30, clipEndSeconds: 40 });
  assert.equal(f.raw.options.downloadFirst, false);
  await audio.seek(4);
  assert.deepEqual(f.raw.seekArgs, [4, 0, 0]);
  f.raw.currentStatus.currentTime = 4;
  assert.equal(audio.status().position, 4);
  assert.equal(audio.status().duration, 10);
  audio.controls({ title: "Podcast" }, { title: "Episode" }, pin);
  assert.equal(f.raw.lockScreen[0], true);
  assert.equal(f.raw.lockScreen[2].showSeekForward, false);
  audio.dispose();
  assert.ok(f.raw.removed && f.raw.released && f.raw.cleared);
});

test("old native clients refuse unbounded PIN playback with rebuild instruction", () => {
  const f = audioFixture(undefined);
  // Undefined default above supplies1; explicitly simulate the absent native getter.
  delete f.raw.podStackerClipBoundsVersion;
  assert.throws(() => f.audioFactory.create("uri", { start: 30, end: 40, pin: {} }), /new PodStacker Android APK/);
  assert.ok(f.raw.removed && f.raw.released);
});

test("combined media-session patch is idempotent and rejects unknown package anchors",()=>{
 const root=path.dirname(require.resolve("expo-audio/package.json"));
 for(const[file,transform]of[["AudioModule.kt",patch.patchAndroidMediaModule],["AudioPlayer.kt",patch.patchAndroidMediaPlayer],["service/AudioMediaSessionCallback.kt",patch.patchAndroidMediaCallback],["service/AudioControlsService.kt",patch.patchAndroidMediaService]]){
  const source=fs.readFileSync(path.join(root,"android/src/main/java/expo/modules/audio",file),"utf8");
  const once=transform(source);assert.equal(transform(once),once);assert.throws(()=>transform("changed package source"),/anchor|locate/);
 }
 const wrapper=fs.readFileSync(path.join(__dirname,"../plugins/PodStackerSessionPlayer.kt"),"utf8");
 assert.match(wrapper,/ForwardingPlayer\(owner\.ref\)/);
 assert.ok(!wrapper.includes("ExoPlayer.Builder"));
 for(const method of ["seekToNext()","seekToNextMediaItem()","seekToPrevious()","seekToPreviousMediaItem()"])assert.ok(wrapper.includes(method));
 assert.match(wrapper,/Player\.Listener by listener/);
});
test("remote commands subscribe once per raw player and reject wrong identities, invalid events and removed listeners",()=>{
 const f=audioFixture(),port=f.audioFactory.create("remote",null),first=[],second=[];
 const unsubscribeFirst=port.subscribeCommands(command=>first.push(command));
 const stale=f.raw.listeners.get("podStackerMediaCommand");
 stale({playerId:"other-player",command:"next"});stale({playerId:f.raw.id,command:"invalid"});assert.deepEqual(first,[]);
 stale({playerId:f.raw.id,command:"next"});assert.deepEqual(first,["next"]);
 const unsubscribeSecond=port.subscribeCommands(command=>second.push(command));assert.equal(f.raw.removedSubscriptions,1);
 stale({playerId:f.raw.id,command:"play"});assert.deepEqual(first,["next"]);
 f.raw.listeners.get("podStackerMediaCommand")({playerId:f.raw.id,command:"previous"});assert.deepEqual(second,["previous"]);
 unsubscribeFirst();unsubscribeSecond();unsubscribeSecond();assert.equal(f.raw.removedSubscriptions,2);
 port.dispose();port.dispose();assert.equal(f.raw.releaseCount,1);assert.equal(f.raw.removeCount,1);
});
test("native immediate Play is enabled only after the initial saved seek resolves, never by download or load",async()=>{
 const f=audioFixture(),port=f.audioFactory.create("remote",null);let finish;
 f.raw.seekTo=(...args)=>{f.raw.seekArgs=args;return new Promise(resolve=>{finish=resolve;});};
 port.load();assert.equal(f.raw.remoteReady,false);
 const pending=port.seek(45);assert.equal(f.raw.remoteReady,false);
 finish();await pending;assert.equal(f.raw.remoteReady,true);assert.deepEqual(f.raw.seekArgs,[45,0,0]);assert.equal(f.raw.playCount,0);
 port.dispose();assert.equal(f.raw.remoteReady,false);
});
test("dispose before a saved seek resolves cannot reactivate transport or deliver late external commands",async()=>{
 const f=audioFixture(),port=f.audioFactory.create("remote",null),commands=[];let finish;
 port.subscribeCommands(command=>commands.push(command));const callback=f.raw.listeners.get("podStackerMediaCommand");
 f.raw.seekTo=()=>new Promise(resolve=>{finish=resolve;});port.load();const pending=port.seek(22);port.dispose();
 callback({playerId:f.raw.id,command:"play"});finish();await pending;
 assert.deepEqual(commands,[]);assert.equal(f.raw.remoteReady,false);assert.equal(f.raw.removedSubscriptions,1);
});
test("clients without the native media-command capability retain existing transport and lock-screen behavior",async()=>{
 const f=audioFixture();delete f.raw.podStackerMediaCommandsVersion;
 const port=f.audioFactory.create("remote",null);const unsubscribe=port.subscribeCommands(()=>{throw Error("Unexpected event");});
 assert.equal(f.raw.listeners.size,0);port.load();await port.seek(20);port.controls({title:"Show"},{title:"Episode"},null);
 assert.equal(f.raw.lockScreen[0],true);assert.equal(f.raw.lockScreen[2].showSeekForward,true);unsubscribe();port.dispose();
 assert.deepEqual(f.raw.readyChanges,[]);
});
test("external command bridge never changes native pin source bounds or introduces a second player",async()=>{
 const f=audioFixture(),pin={title:"Pin"},port=f.audioFactory.create("local",{start:30,end:40,pin}),commands=[];
 port.subscribeCommands(command=>commands.push(command));port.load();await port.seek(4);port.controls({title:"Show"},{title:"Episode"},pin);
 const snapshot=JSON.stringify(f.raw.source);
 for(const command of ["play","pause","next","previous"])f.raw.listeners.get("podStackerMediaCommand")({playerId:f.raw.id,command});
 assert.deepEqual(commands,["play","pause","next","previous"]);assert.equal(JSON.stringify(f.raw.source),snapshot);
 assert.equal(f.raw.source.clipStartSeconds,30);assert.equal(f.raw.source.clipEndSeconds,40);assert.equal(f.raw.createCount,1);
 assert.equal(f.raw.lockScreen[2].showSeekBackward,false);port.dispose();
});

test("native cleanup attempts every release step once even when any preceding native operation fails", () => {
  for (const failedStep of ["commands", "ready", "pause", "controls", "remove", "release"]) {
    const f = audioFixture();
    const port = f.audioFactory.create("remote", null);
    const calls = [];
    const failure = new Error("Native " + failedStep + " failed");
    const failAt = step => {
      calls.push(step);
      if (step === failedStep) throw failure;
    };
    const addListener = f.raw.addListener.bind(f.raw);
    f.raw.addListener = (...args) => {
      const subscription = addListener(...args);
      return { remove() { subscription.remove(); failAt("commands"); } };
    };
    const commands = [];
    port.subscribeCommands(command => commands.push(command));
    const staleCommand = f.raw.listeners.get("podStackerMediaCommand");
    f.raw.setPodStackerRemoteReady = () => failAt("ready");
    f.raw.pause = () => failAt("pause");
    f.raw.clearLockScreenControls = () => failAt("controls");
    f.raw.remove = () => failAt("remove");
    f.raw.release = () => failAt("release");

    assert.throws(() => port.dispose(), error => error === failure);
    assert.deepEqual(calls, ["commands", "ready", "pause", "controls", "remove", "release"]);
    staleCommand({ playerId: f.raw.id, command: "play" });
    assert.deepEqual(commands, []);
    port.dispose();
    assert.equal(calls.length, 6);
    assert.equal(f.raw.createCount, 1);
  }
});

test("remote identities support declared numeric IDs and Android UUID IDs while rejecting malformed identities",()=>{
 for(const id of [41,"cbd5b128-13fe-4cf8-8544-3829e0affb5e"]){
  const f=audioFixture();f.raw.id=id;const port=f.audioFactory.create("remote",null),commands=[];
  port.subscribeCommands(command=>commands.push(command));const callback=f.raw.listeners.get("podStackerMediaCommand");
  for(const playerId of [undefined,null,NaN,Infinity,"","wrong-player"])callback({playerId,command:"next"});
  assert.deepEqual(commands,[]);
  callback({playerId:id,command:"play"});assert.deepEqual(commands,["play"]);
  if(typeof id==="number"){callback({playerId:String(id),command:"pause"});assert.deepEqual(commands,["play","pause"]);}
  port.dispose();
 }
});
