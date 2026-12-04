const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const media = require("../plugins/withPodStackerMedia.cjs");
const { patchAndroidMediaService } = require("../plugins/withPodStackerAudio.cjs");

// Exact source emitted by the November 18 plugin, needed to verify safe upgrades.
const legacyStart = "  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {\n    // PODSTACKER_SERVICE_FOREGROUND_START_V1\n    // Android can restart this service after losing the in-memory player.\n    // Satisfy the foreground deadline even when no media session survived.\n    postOrStartForegroundNotification(startInForeground = true)\n    if (mediaSession == null) {\n      stopForeground(STOP_FOREGROUND_REMOVE)\n      stopSelfResult(startId)\n      return START_NOT_STICKY\n    }\n\n    // Handle media button actions dispatched from notification";

function transformations() {
  const result = [];
  media.patchService("", (input, id, before, after) => {
    result.push({ id, before, after });
    return input;
  });
  return result;
}

function serviceFixtures() {
  const packageRoot = path.dirname(require.resolve("expo-audio/package.json"));
  const source = fs.readFileSync(path.join(packageRoot, "android/src/main/java/expo/modules/audio/service/AudioControlsService.kt"), "utf8").replace(/\r\n/g, "\n");
  const edits = transformations();
  let pristine = source;
  for (const change of [...edits].reverse()) {
    const applied = change.id === "SERVICE_FOREGROUND_START" && pristine.includes(legacyStart)
      ? legacyStart : change.after;
    if (pristine.includes(applied)) {
      assert.equal(pristine.split(applied).length, 2, "Fixture has one exact " + change.id + " patch");
      pristine = pristine.replace(applied, change.before);
    }
  }
  assert.ok(!pristine.includes("PODSTACKER_"), "Fixture restores the unpatched package source");
  let legacy = pristine;
  for (const change of edits) {
    assert.equal(legacy.split(change.before).length, 2);
    legacy = legacy.replace(change.before, change.id === "SERVICE_FOREGROUND_START" ? legacyStart : change.after);
  }
  return { pristine, legacy };
}

test("service repair applies to pristine SDK54 source, upgrades the exact previous patch, and remains idempotent", () => {
  const { pristine, legacy } = serviceFixtures();
  const fixed = patchAndroidMediaService(pristine);
  assert.equal(patchAndroidMediaService(legacy), fixed);
  assert.equal(patchAndroidMediaService(fixed), fixed);
  assert.equal(patchAndroidMediaService("// unrelated prefix\n" + fixed), "// unrelated prefix\n" + fixed);
  const windows = legacy.replace(/\n/g, "\r\n");
  assert.equal(patchAndroidMediaService(windows), fixed.replace(/\n/g, "\r\n"));
});

test("empty sticky restart exits before foreground promotion, while explicit starts retain their notification deadline", () => {
  const { pristine } = serviceFixtures();
  const source = patchAndroidMediaService(pristine);
  const start = source.indexOf("  override fun onStartCommand(");
  const end = source.indexOf("    // Handle media button actions dispatched from notification", start);
  const startup = source.slice(start, end);
  const emptyRestart = startup.indexOf("if (intent == null && mediaSession == null)");
  const promotion = startup.indexOf("postOrStartForegroundNotification(startInForeground = true)");
  assert.ok(emptyRestart >= 0 && emptyRestart < promotion);
  const earlyExit = startup.slice(emptyRestart, promotion);
  assert.match(earlyExit, /stopSelfResult\(startId\)/);
  assert.match(earlyExit, /return START_NOT_STICKY/);
  assert.match(startup.slice(promotion), /if \(mediaSession == null\)[\s\S]*stopForeground\(STOP_FOREGROUND_REMOVE\)/);
  assert.ok(!/\.play\(|\.prepare\(|setMediaSource\(|createAudioPlayer\(/.test(startup));
});

test("foreground denial handling is Android-version gated, stops the service, and rethrows unrelated exceptions", () => {
  const { pristine } = serviceFixtures();
  const source = patchAndroidMediaService(pristine);
  const handler = source.slice(source.indexOf("    } catch (error: IllegalStateException)"), source.indexOf("    // Handle media button actions dispatched from notification"));
  assert.match(handler, /Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.S &&\s*error is android\.app\.ForegroundServiceStartNotAllowedException/);
  assert.match(handler, /clearSessionInternal\(\)\s*stopSelfResult\(startId\)\s*return START_NOT_STICKY/);
  assert.match(handler, /\n      throw error\n/);
  assert.ok(!handler.includes("catch (error: Exception)"));
});

test("modified or duplicate legacy and corrected service patches are rejected", () => {
  const { pristine, legacy } = serviceFixtures();
  const fixed = patchAndroidMediaService(pristine);
  const marker = "PODSTACKER_SERVICE_RESTART_GUARD_V1";
  assert.throws(() => patchAndroidMediaService(legacy.replace("startInForeground = true", "startInForeground = false")), /legacy native patch changed/);
  assert.throws(() => patchAndroidMediaService(fixed.replace("intent == null && mediaSession == null", "intent == null")), /existing native patch changed/);
  assert.throws(() => patchAndroidMediaService(fixed + "\n// " + marker), /existing native patch changed/);
  assert.throws(() => patchAndroidMediaService(legacy + "\n" + legacyStart), /legacy native patch changed/);
  assert.throws(() => patchAndroidMediaService(fixed.replace("PODSTACKER_SERVICE_FOREGROUND_START_V1", "REMOVED_MARKER")), /native patch changed|anchor/);
});
