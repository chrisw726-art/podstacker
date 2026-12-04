# PodStacker native Pin clip processing

This private local Expo module adds **file processing**, not another player. The existing
`PlayerProvider`, playback controller, expo-audio engine, media session and background service
remain playback authorities. No microphone, audio-session or audio-focus permission is added.
No audio leaves the device.

## Build compatibility

- Expo SDK 54 / Expo Modules Core 3 / React Native 0.81.5, including the new architecture.
- Android uses `androidx.media3:media3-transformer:1.8.0`, matching expo-audio 1.1.1's
  Media3 version. Never upgrade just one Media3 module independently.
- iOS 15.1+ uses system AVFoundation. No FFmpeg framework, paid service or npm dependency.
- Expo autolinks local modules from the default `./modules` directory. Both platform
  resolution checks are covered by `tests/native-pin-clips.test.cjs`.
- A **new native Android APK** is required. Existing APKs and Expo Go do not acquire this
  module through JavaScript updates. iOS requires a new native build and CocoaPods linking.
- Android Kotlin compilation was validated locally. iOS compilation requires macOS/Xcode;
  neither native extraction nor iOS compilation has been claimed as phone-tested.

## JavaScript contract

Access with `requireOptionalNativeModule('PodStackerClips')` and gate the extraction action
when it is unavailable. Existing reference Pin playback must remain available on old clients.

```ts
getCapabilities(): { version: 1; outputFormat: 'audio/mp4'; toleranceMs: 150 }
extract({ sourceUri, outputUri, startMs, endMs, operationId? }): Promise<{
  uri: string; durationMs: number; sizeBytes: number; decodable: true;
  startMs: number; endMs: number;
}>
inspect({ uri }): Promise<{ durationMs: number; sizeBytes: number; decodable: true }>
cancel(operationId: string): Promise<void>
```

Only `file://` URLs inside the app's private documents/files/cache directories are accepted.
The destination must be new and different from the source. The module never deletes or
rewrites source audio. Conversion is serial; concurrent extraction attempts are rejected.
The transaction/storage service is responsible for journal recovery, promotion into persistent
storage, Pin updates, subsequent source deletion, and recovery of process-killed partial files.
Cancellation stops native processing and removes only the unfinished destination.

## Formats and accuracy

Output is audio-only AAC in an M4A/MP4 container. Android Media3 selects lossless transmuxing
for compatible audio where supported, otherwise decodes and re-encodes at a requested
160 kb/s using MediaCodec. iOS uses Apple's audio-only M4A export preset, including gapless
playback metadata. It does not promise lossless export of every input.

Common MP3, AAC/M4A, WAV/PCM, FLAC and Ogg/Opus/Vorbis inputs are supported **where the
device's installed extractor/decoder/exporter supports them**. Format support differs by
Android version and device; AVFoundation support differs from Android (notably Ogg).
Encrypted/DRM, damaged, truncated, unsupported codecs and nonlocal streams fail safely.
The application must retain the original episode when any clip cannot be verified.

Requested start/end times are passed to the platform's media-timestamp clip operation; byte
offset slicing is never used. Compressed codecs use frame boundaries and may add encoder
priming/padding, so sample-perfect losslessness cannot be promised. The accepted duration
tolerance is **150 milliseconds**, suitable for typical AAC frame/encoder padding at podcast
sample rates. The exact original start/end remain in Pin metadata; clip-relative playback starts
at zero. Do not replace original timestamps with encoded-file timestamps.

Every successful result has been fully decoded to PCM using bounded native buffers. The
module verifies a nonempty audio track, complete decode to EOS, positive duration, and
agreement between decoded duration, container duration, and requested clip length (150 ms).
This verifies decodability/duration; it is not an independent acoustic proof that the first sample
matches the original requested waveform. Physical tests should listen to known boundary
phrases. All buffers are discarded immediately; full clips are never loaded into JS memory.
Verification has a five-minute wall-clock timeout. Native errors reject rather than allowing
deletion; the central preservation transaction must handle that rejection.

## Required device validation

On a newly built Android app: create 5-second and several-minute Pins near the start, middle
and end of MP3 and M4A episodes; convert them; listen around both boundaries; delete source;
enable airplane mode; play via Pins and Stacks; seek/skip in both directions; test screen-off,
Bluetooth controls, cancellation, low disk space, unsupported audio and process interruption.
Repeat supported-codec tests on iOS after Xcode compilation. Verify source files always remain
when an extraction, decoder or storage commit fails.

## Primary references

- [Expo custom native code](https://docs.expo.dev/workflow/customizing/)
- [Expo autolinking and local module directory](https://docs.expo.dev/modules/autolinking/)
- [Media3 Transformer setup/threading](https://developer.android.com/media/media3/transformer/getting-started)
- [Media3 supported formats](https://developer.android.com/media/media3/transformer/supported-formats)
- [Exact 1.8.0 Transformer API source](https://github.com/androidx/media/blob/1.8.0/libraries/transformer/src/main/java/androidx/media3/transformer/Transformer.java)
- [Apple audio-only export preset](https://developer.apple.com/documentation/avfoundation/avassetexportpresetapplem4a)
- [Apple AVAssetReaderOutput](https://developer.apple.com/documentation/avfoundation/avassetreaderoutput)
