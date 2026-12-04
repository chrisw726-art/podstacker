# Phase 3 — Shareable Pins

Implemented in the existing Android app. The signed local Samsung APK is ready; physical-device tests have not been performed. No cloud build, Google Play publication, phone installation, Git commit or push was performed.

## Features

- One themed Share Pin sheet opened from expanded saved Pins, individual Archive Pins, and the existing landscape Pin inspector.
- Pin title, podcast, episode, validated optional artwork, original clip times/duration, optional personal message, native Android Share, Copy Link, visible copy confirmation, retry and Close.
- Native text sharing uses the OS chooser and compatible installed apps. No Facebook/Messenger SDK, account system or social login was added.
- Pin notes are never automatically included. Independent audio files are never uploaded, attached, regenerated or sent. Sharing does not call the player, pause, seek, release, download or storage-mutation APIs.

## Sharing architecture

The only production endpoint is [https://podstacker.app/player](https://podstacker.app/player). Links use exactly audio/title/podcast/episode/start/end and optional artwork/episodeUrl, encoded with URLSearchParams. The separate web project was not edited. Its public deployment was read-only inspected and matches that parameter contract.

The pure pinSharing utility validates URLs, finite nonnegative original start and greater end timestamps, text and URL/message lengths. It builds the default message plus only an explicitly entered personalized message. It never reads notes, local URIs, device identifiers or listening positions.

sharePinMetadata reads the latest existing Pin, then recovers missing metadata only from matching podcastId AND episodeId in existing local caches. Complete snapshots still share after Library/download deletion or malformed unrelated cache contents. Legacy decimal-string timestamps are interpreted as original seconds; blanks, booleans, null, clock strings and invalid values are rejected. Missing essential information produces a helpful error without inventing source metadata or timestamps.

Original HTTPS publisher URLs and public tracking paths/query parameters are retained. HTTP is not globally rewritten: only existing supported dts.podtrac.com and feeds.soundcloud.com routes can be tested using their otherwise identical HTTPS form. A native expo/fetch HEAD probe checks each redirect before requesting it, uses manual redirects and credentials omit, and limits the entire operation to seven seconds/six redirects. It never downloads an episode body into JavaScript. A public publisher may redirect to a temporary signed CDN URL for transport; that URL is never returned, persisted, copied or shared. Only the verified stable publisher/tracker URL is placed in the outgoing link. Unknown/failed/incompatible HTTP links show an explanation. A bounded ten-minute in-memory proof cache avoids repeated identical probes.

## Metadata and compatibility

Only optional episodeUrl fields were added to Episode, Pin and download snapshots. RSS plain links or Atom alternate HTML links supply the actual webpage when available; self/enclosure/API links are excluded. Capture, Downloads, Archive and queued playback metadata preserve that field. Old records need no migration, and sharing does not rewrite old records. The existing audioUrl, original Pin start/end, IDs, notes, ordering, playback progress and independentAudio fields remain intact. No audio files or storage keys are changed.

Expo Clipboard8.0.8 is the only dependency addition, matching the installed Expo SDK54 bundled version. Existing expo-audio1.1.1, player/runtime, native audio patches and independent clip module remain in place. New native clipboard code requires installing this new APK; a JavaScript-only update is insufficient.

## Privacy and security

- All matching source feed contexts are checked, so a public saved feed cannot conceal a private recovery source.
- Unsupported/local schemes, userinfo credentials, recognized auth/API/signature/session/device query parameters, known private feeds/providers, private/local IPs and hostnames, unsafe ports, nested redirects, encoded credential containers and excessive encoding depth are blocked. Values are not silently credential-stripped to create a misleading public URL.
- Query/path tracking information is preserved when safe. Unsafe optional artwork/webpage values are omitted rather than loaded or leaked. Preview artwork loads only after the complete sharing payload validates.
- Public metadata visibility is disclosed in the sheet. No notes, local paths, device IDs, analytics, database, backend, proxy, cloud audio store, paid API, attachment/audiogram/video or social SDK was added.
- Full generated URLs are never truncated; links over16,000 characters show an error. Personal messages over2,000 UTF-16 code units remain visible with an explanation and disabled Share; Copy Link remains available.
- Native/clipboard failures show generic safe text. Android does not reliably distinguish chooser cancellation from sharing; the UI never claims a message was posted or delivered.

Client-side URL inspection cannot prove arbitrary DNS ownership, licensing or public status, and cannot recognize every possible opaque private token embedded in an ordinary-looking path. The policy is deliberately conservative for recognizable private sources. Only share public publisher sources. This is a real limitation, not a claim that every private URL is detectable. Publisher outages, geoblocking, CORS and destination-app behavior can also affect recipient playback; no proxy is used to bypass them. Some valid public URLs may be conservatively rejected, and some target apps impose shorter limits or ignore message/prefill text.

## Validation

- Full existing/new suite: **512/512 passed**,0 failures. It includes the prior Pin/storage/player/Library/download/audiobook/navigation regressions.
- TypeScript: npm run typecheck passed.
- New security tests run against Node URL and the actual installed Expo Android URL implementation, including Unicode host normalization and a runtime without atob/Buffer.
- HTTP tests cover pre-request redirect rejection, private intermediate targets, loops, timeout, no cookies, signed CDN transport-only use and the installed SDK54 native manual-redirect implementation.
- UI tests cover metadata-only sharing, default/personal messages, no notes, URL-only Copy, safe artwork, cancellation, failures, duplicate taps, stale metadata and entry-point delegation.
- No standalone JavaScript lint script/config exists; ESLint was not introduced. Android release lint tasks completed as part of the successful Gradle build.
- Final local :app:assembleRelease ARM64 build succeeded in54seconds. Existing release signer was supplied only through a temporary Gradle override; project signing configuration and application identifier were not edited. Temporary secret material was cleaned afterward.
- Final APK verification passed: production package, ARM64, nondecreasing version, matching certificate, all retained feature markers/native crash guards, actual native Pin clip and Clipboard class definitions plus Expo registration, complete Hermes string table and Phase3 functions including both final base64 decoders. No new Android permissions were added. Existing RECORD_AUDIO remains declared by prior dependencies; sharing does not request or use it.
- Physical SMS/Facebook/Messenger/email sharing, browser boundary playback and Samsung runtime behavior have **not** been tested by Codex. Those are the checklist below.

## APK

Exact file on this laptop:

~~~text
C:\Users\chris\Desktop\Wojo-labs\podstacker4-main\podstacker4-main\.local-build\PodStacker-Phase3-Shareable-Pins.apk
~~~

- Size: 38,328,204 bytes.
- Package: com.chris.w726.podstacker; versionCode:1; ARM64:true.
- Certificate SHA-256: 88f00867f50edbf02bb8d229e0139ed0362c723aef69f798f3714024b2c4686a (matches the prior signed release).
- APK SHA-256: a1230f79b45fd03d781ae18931903e408aa4230a20ab5d7d86338de878dc3071.

This is the physical Samsung release APK, not the earlier x86_64/.localtest validation package. It has not been uploaded or published; the path above is a laptop file, not an Internet download link.

To install manually, transfer this APK to the Samsung's Downloads folder using USB/file transfer or an already trusted transfer method. Open it in My Files and choose Update, allowing that installer source if Android prompts. Keep the existing app installed to retain its app data. Do not uninstall it to work around an installation/version/signing error; report the error instead. No phone installation was run here.

## Physical Samsung Galaxy S24+ checklist

1. Open an existing real public podcast Pin; choose Share Pin. Verify title/podcast/episode/artwork and original duration/timestamps, with an empty optional message field.
2. Share a test link through SMS, Facebook, Messenger and email, using yourself or a test recipient. Verify available apps and link handling. Target apps may handle captions/previews differently.
3. Add a personalized message; verify it appears in the native outgoing text where the destination supports it. Verify private notes were not automatically added. Cancel the chooser; the app must remain usable without a false delivery claim.
4. Copy Link. Verify visible confirmation and paste into a text field: only the complete URL should be present, without message/notes/local paths. Try repeated taps and error/retry cases.
5. Open the link on another device/browser without PodStacker installed or an account. Verify the correct podcast audio starts at the original start, stops at the original end, and repeated playback returns to that start.
6. Convert a Pin to independent audio, delete its original downloaded episode through the existing safe workflow, restart, and share it again. Verify the outgoing link still uses publisher audio and original episode times, never the local clip or zero-based independent times. Recipient streaming still needs publisher/network availability.
7. Try an older Pin with cached recoverable metadata; try one missing its original remote URL or end time and confirm a helpful error without playback interruption or record changes.
8. Try public HTTP podcast links on supported trackers and an unsupported HTTP host. Verification should retain the tracker and never silently publish an unproven HTTPS rewrite. Check private/signed-source errors and missing artwork behavior.
9. Recheck portrait/landscape player, screen-off/background playback, Bluetooth, speed, resume, independent Pin bounds/queues, Pin editing/deletion, Downloads/Library/ordering, Stacks' current implementation, Search and Audiobooks playback/downloads. Sharing should not switch or release the active playback session.

## Changed files

- [app/(tabs)/downloads.tsx](app/(tabs)/downloads.tsx) — Preserve optional episode webpage when starting a downloaded episode; playback logic unchanged.
- [app/(tabs)/pins.tsx](app/(tabs)/pins.tsx) — Add one Share Pin action in expanded saved-Pin details, including missing-source Pins.
- [app/_layout.tsx](app/_layout.tsx) — Mount the single shared SharePinProvider inside the existing providers.
- [app/pin-archive.tsx](app/pin-archive.tsx) — Add Share Pin actions for archived episode Pins; retain optional webpage metadata.
- [package-lock.json](package-lock.json) — Lock that one added package; no unrelated dependency upgrades.
- [package.json](package.json) — Add only Expo SDK54-compatible expo-clipboard8.0.8 for Copy Link.
- [src/components/SharePinSheet.tsx](src/components/SharePinSheet.tsx) — Themed metadata preview, optional message, native share, URL-only clipboard, confirmation, safe errors, duplicate/stale guards.
- [src/components/player/LandscapePlayer.tsx](src/components/player/LandscapePlayer.tsx) — Add a Share Pin action to the existing landscape Pin inspector without changing transport or layouts.
- [src/lib/downloadPlaybackQueue.ts](src/lib/downloadPlaybackQueue.ts) — Pass optional publisher episode webpage through existing queued Episode metadata.
- [src/lib/pinSharing.ts](src/lib/pinSharing.ts) — Pure central URL/message builder, original bounds, exact parameter encoding, public URL/privacy policy and explicit length errors.
- [src/lib/rss.ts](src/lib/rss.ts) — Capture actual RSS/Atom alternate HTML episode links; do not infer them from audio URLs or GUIDs.
- [src/lib/shareHttpsProbe.ts](src/lib/shareHttpsProbe.ts) — SDK54 native manual-redirect HEAD verification with each-hop public-origin checks, no cookies/auth/audio-body reads.
- [src/lib/sharePinMetadata.ts](src/lib/sharePinMetadata.ts) — Read-only recovery from matching Pin/Library/episode/download snapshots and verified HTTPS upgrade for existing supported tracker hosts.
- [src/state/downloads.ts](src/state/downloads.ts) — Add optional episodeUrl snapshot to new download records; no queue or deletion logic changes.
- [src/state/pins.tsx](src/state/pins.tsx) — Save optional original episodeUrl with new captures; original remote audio and timestamps remain unchanged.
- [src/types/podcast.ts](src/types/podcast.ts) — Optional Episode.episodeUrl and Pin.episodeUrl only; no storage keys or record identity changes.
- [tests/audiobook-capture.test.cjs](tests/audiobook-capture.test.cjs) — Verify webpage metadata survives capture while audiobook capture restrictions and existing behavior remain covered.
- [tests/landscape-player.test.cjs](tests/landscape-player.test.cjs) — Share action delegation and existing landscape/control regressions.
- [tests/pin-sharing.test.cjs](tests/pin-sharing.test.cjs) — URL encoding/contract, original bounds, credentials/private/local URLs, nested encoding, tracking, messages and length limits on Node and installed Expo URL.
- [tests/pin-storage-ui.test.cjs](tests/pin-storage-ui.test.cjs) — Archive share delegation and regression fixtures.
- [tests/pin-ui-races.test.cjs](tests/pin-ui-races.test.cjs) — Update share context fixture while retaining existing playback/deletion race tests.
- [tests/pins-screen.test.cjs](tests/pins-screen.test.cjs) — Share delegation including missing audio and existing Pin presentation checks.
- [tests/share-https-probe.test.cjs](tests/share-https-probe.test.cjs) — Per-hop validation, signed CDN transport-only URLs, timeout/redirect budget, native manual redirect/no-cookie capability guards.
- [tests/share-pin-metadata.test.cjs](tests/share-pin-metadata.test.cjs) — Independent/deleted-download/legacy metadata, both-ID matching, malformed caches, safe HTTP, original decimal seconds and optional webpages.
- [tests/share-pin-ui.test.cjs](tests/share-pin-ui.test.cjs) — Default/personal messages, no notes, copy-only URL, safe previews/errors, cancellation, double taps, stale responses and one provider.
- [PHASE3_SHAREABLE_PINS.md](PHASE3_SHAREABLE_PINS.md) — This feature, file inventory, security limits, validation evidence, exact APK location and physical Samsung checklist.

The pre-edit reversible source checkpoint is C:/Users/chris/AppData/Local/Temp/podstacker-before-shareable-pins-20261202. The work stays within the specified PodStacker project; WyoLabWorks, other PodStacker copies and the separate web project were not modified. No commits/pushes were made. No implementation blocker remains; real-device acceptance testing and provider-specific browser behavior remain outstanding.

## References

- [React Native0.81 native Share API and Android cancellation behavior](https://reactnative.dev/docs/0.81/share).
- [Expo SDK54 Clipboard source/API](https://github.com/expo/expo/blob/sdk-54/packages/expo-clipboard/src/Clipboard.ts).
- Installed Expo54 fetch implementation and Android NativeRequest manual redirect/no-cookie behavior are checked by the focused tests; general latest-SDK documentation was not substituted for installed APIs.
