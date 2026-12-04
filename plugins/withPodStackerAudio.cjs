const fs = require("node:fs");
const { createHash } = require("node:crypto");
const path = require("node:path");
const { withDangerousMod } = require("expo/config-plugins");
const media = require("./withPodStackerMedia.cjs");
const VERSION = "1.1.1";

// Versioned native extension of the SAME Expo Audio player; no second engine.
function edit(input, id, before, after) {
  const eol = input.includes("\r\n") ? "\r\n" : "\n";
  const text = input.replace(/\r\n/g, "\n");
  const marker = "PODSTACKER_" + id + "_V1";
  if (text.includes(marker)) {
    if (text.split(marker).length !== 2 || text.split(after).length !== 2) {
      throw new Error(id + ": existing native patch changed; inspect manually");
    }
    return input;
  }
  if (text.split(before).length !== 2) {
    throw new Error(id + ": expected one expo-audio@" + VERSION + " source anchor");
  }
  return text.replace(before, after).replace(/\n/g, eol);
}

function patchAndroidRecords(input) {
  return edit(input, "SOURCE_BOUNDS",
`class AudioSource(
  @Field val uri: String?,
  @Field val headers: Map<String, String>?
) : Record`,
`// PODSTACKER_SOURCE_BOUNDS_V1
class AudioSource(
  @Field val uri: String?,
  @Field val headers: Map<String, String>?,
  @Field val clipStartSeconds: Double? = null,
  @Field val clipEndSeconds: Double? = null
) : Record`);
}

function patchAndroidModule(input) {
  let output = edit(input, "CLIP_IMPORT",
"import androidx.media3.exoplayer.source.MediaSource",
"// PODSTACKER_CLIP_IMPORT_V1\nimport androidx.media3.exoplayer.source.MediaSource\nimport androidx.media3.exoplayer.source.ClippingMediaSource");
  output = edit(output, "CLIP_SOURCE",
"    return buildMediaSourceFactory(factory, mediaItem)",
`    // PODSTACKER_CLIP_SOURCE_V1
    val mediaSource = buildMediaSourceFactory(factory, mediaItem)
    if (source.clipStartSeconds == null && source.clipEndSeconds == null) {
      return mediaSource
    }
    val start = source.clipStartSeconds ?: 0.0
    val end = source.clipEndSeconds
      ?: throw IllegalArgumentException("A PIN clip requires an end time")
    require(start.isFinite() && end.isFinite() && start >= 0.0 && end > start && end <= Long.MAX_VALUE.toDouble() / 1_000_000.0) {
      "Invalid PIN clip bounds"
    }
    return ClippingMediaSource.Builder(mediaSource)
      .setStartPositionUs((start * 1_000_000.0).toLong())
      .setEndPositionUs((end * 1_000_000.0).toLong())
      .build()`);
  output = edit(output, "CLIP_CAPABILITY",
`      Property("id") { player ->
        player.id
      }`,
`      // PODSTACKER_CLIP_CAPABILITY_V1
      Property("podStackerClipBoundsVersion") { _: AudioPlayer -> 1 }
      Property("id") { player ->
        player.id
      }`);
  // Media3 owns focus for app AND native notification/Bluetooth commands.
  const start = "  private fun requestAudioFocus() {";
  const finish = "\n  private fun releaseAudioFocus() {";
  const text = output.replace(/\r\n/g, "\n");
  if (!text.includes("PODSTACKER_NATIVE_FOCUS_V1")) {
    const from = text.indexOf(start);
    const to = text.indexOf(finish, from);
    if (from < 0 || to < 0) throw new Error("Cannot locate Expo Audio focus implementation");
    const hash = createHash("sha256").update(text.slice(from, to)).digest("hex");
    if (hash !== "2387945f06960a5130b0438fe2ab845f2c5e921f12aa25f75719bd6e43aa5cd5") {
      throw new Error("Expo Audio focus source differs from verified1.1.1; inspect before patching");
    }
    output = edit(output, "NATIVE_FOCUS", text.slice(from, to),
`  // PODSTACKER_NATIVE_FOCUS_V1
  private fun requestAudioFocus() {
    // ExoPlayer's AudioFocusManager owns focus, including remote commands.
  }
`);
  } else if (text.split("PODSTACKER_NATIVE_FOCUS_V1").length !== 2 || !text.includes("private fun requestAudioFocus() {\n    // ExoPlayer's AudioFocusManager owns focus, including remote commands.\n  }")) {
    throw new Error("Native focus patch changed; inspect manually");
  }
  return output;
}

function patchAndroidPlayer(input) {
  return edit(input, "MEDIA_FOCUS",
"    .setAudioAttributes(AudioAttributes.DEFAULT, false)",
`    // PODSTACKER_MEDIA_FOCUS_V1
    .setAudioAttributes(
      AudioAttributes.Builder()
        .setUsage(C.USAGE_MEDIA)
        .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
        .build(),
      true
    )
    .setHandleAudioBecomingNoisy(true)
    // Native media CPU/network locks allow the SCREEN to sleep normally.
    .setWakeMode(C.WAKE_MODE_NETWORK)`);
}

function patchAndroidMediaModule(input) { return media.patchModule(patchAndroidModule(input), edit); }
function patchAndroidMediaPlayer(input) { return media.patchPlayer(patchAndroidPlayer(input), edit); }
function patchAndroidMediaCallback(input) { return media.patchCallback(input, edit); }
function patchAndroidMediaService(input) { return media.patchService(input, edit); }

function applyNativePatch(projectRoot) {
  const project = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
  if (!project.expo?.autolinking?.android?.buildFromSource?.includes("expo-audio")) {
    throw new Error("PodStacker requires expo.autolinking.android.buildFromSource to include expo-audio; prebuilt AARs do not contain native PIN bounds.");
  }
  const packagePath = require.resolve("expo-audio/package.json", { paths: [projectRoot] });
  const pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"));
  if (pkg.version !== VERSION) {
    throw new Error("PodStacker native audio requires expo-audio@" + VERSION + "; got " + pkg.version);
  }
  const root = path.dirname(packagePath);
  const plans = [
    ["android/src/main/java/expo/modules/audio/AudioRecords.kt", patchAndroidRecords],
    ["android/src/main/java/expo/modules/audio/AudioModule.kt", patchAndroidMediaModule],
    ["android/src/main/java/expo/modules/audio/AudioPlayer.kt", patchAndroidMediaPlayer],
    ["android/src/main/java/expo/modules/audio/service/AudioMediaSessionCallback.kt", patchAndroidMediaCallback],
    ["android/src/main/java/expo/modules/audio/service/AudioControlsService.kt", patchAndroidMediaService],
  ].map(([file, transform]) => {
    const filePath = path.join(root, file);
    const before = fs.readFileSync(filePath, "utf8");
    return { filePath, before, after: transform(before) };
  });
  for (const generated of media.generatedFiles()) {
    const filePath = path.join(root, generated.file);
    const before = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : null;
    if (before !== null && before !== generated.source) throw new Error("Generated native media wrapper changed; inspect before replacing.");
    plans.push({ filePath, before, after: generated.source });
  }
  // Validate every transformation before writing any dependency source.
  for (const plan of plans) {
    if (plan.before !== plan.after) fs.writeFileSync(plan.filePath, plan.after, "utf8");
  }
}

function withPodStackerAudio(config) {
  return withDangerousMod(config, ["android", async mod => {
    applyNativePatch(mod.modRequest.projectRoot);
    return mod;
  }]);
}
module.exports = withPodStackerAudio;
Object.assign(module.exports, { applyNativePatch, patchAndroidRecords, patchAndroidModule, patchAndroidPlayer, patchAndroidMediaModule, patchAndroidMediaPlayer, patchAndroidMediaCallback, patchAndroidMediaService });

if (require.main === module && process.argv.includes("--apply")) {
  applyNativePatch(path.resolve(__dirname, ".."));
  console.log("Verified PodStacker native audio extension for expo-audio@" + VERSION);
}
