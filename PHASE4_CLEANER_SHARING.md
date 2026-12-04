# Phase 4 Final — URL-only sharing

December 3, 2026. Current release report. The earlier Fix1 and Phase4 reports below are retained as historical records and are superseded by this section.

## Phase4 acceptance — ACCEPTED

**Accepted December 3, 2026**, based on the owner's physical acceptance testing of **PodStacker-Phase4-Final.apk** on a **Samsung Galaxy S24+**. The owner reports that **all seven core phone tests passed**. This is owner-reported acceptance; Codex did not perform those seven phone tests and no individual test results beyond that statement are invented here.

The accepted APK remains unchanged: SHA-256 **90d3b5e05d05b12c931e9615a166fc196c3c9bcd8a6e96a75dbbcf2ffc8b5399**. The owner has approved committing and pushing the Android Phase4 changes. Existing APKs must be preserved.

Facebook and Facebook Messenger testing are intentionally deferred until closer to public release. The existing two Android lint errors and 27 warnings remain outstanding pre-release work; they do not change the recorded owner acceptance of the seven core phone tests.

### Outstanding pre-release tasks

- [ ] Facebook: before public release, test URL-only sharing, artwork/title/domain preview, clickable playback and original clip bounds on real receiving devices. Testing is intentionally deferred and was not part of Phase4 core acceptance.
- [ ] Facebook Messenger: perform the corresponding real-device URL-only share/preview/playback tests before public release. Testing is intentionally deferred; do not represent it as completed.
- [ ] Android lint NewApi: review/remediate android/app/src/main/res/values/styles.xml:12 (android:windowSplashScreenBehavior requires API33 while minSdk24), then rerun full release lint.
- [ ] Android lint NotificationPermission: review/remediate the POST_NOTIFICATIONS finding for expo.modules.audio.service.AudioControlsService in AndroidManifest.xml analysis, preserving existing media/background behavior, then rerun full release lint.
- [ ] Android lint warnings: triage all 27 existing warnings, fix actionable findings or record an explicit pre-release disposition, and rerun the full check. Full lint currently has 2 errors and 27 warnings; do not describe it as passing.

### Separate website favicon delivery

The official PodStacker favicon is recorded separately in website commit **5353d5877c67fcb2e9362688d48b63e1f5402229** ([GitHub commit](https://github.com/chrisw726-art/podstacker-web/commit/5353d5877c67fcb2e9362688d48b63e1f5402229)). The associated [Vercel deployment](https://vercel.com/chrisw726-arts-projects/podstacker-web/5gJ2fydA12SSBXSrWMaJCSS6cTGf) has been verified successful. Website player/compressed-link behavior is unchanged.

**Phase5 short links and online storage are indefinitely deferred and have not been started.** This acceptance does not authorize any Phase5 work or unrelated functionality changes.


## Delivered behavior

The ready Share Pin window now offers exactly **Share** and **Copy URL**. Artwork, Pin title, podcast and episode titles, original clip duration/timestamps and the privacy notice remain. The header close X, backdrop, Android Back, loading/error retry and busy/stale-response protections remain. The redundant bottom Close button and keyboard-only wrapper were removed.

**Share sends exactly the already-prepared optimized URL.** It supplies no message wrapper, personal text, title, subject, added whitespace/newline or attachment. Copy URL copies the identical prepared string. A personal message can be sent separately by the user in the receiving application.

The old personal-message input/state/limits, automatically generated sharing prose and temporary compression diagnostic UI/helper were removed. Compression choice and private-source validation were not changed.

## Actual Android share contract

The application calls Share.share({ message: selected.url }) with exactly one argument and one own payload key. Clipboard.setStringAsync(selected.url) receives that same value. These calls are at src/components/SharePinSheet.tsx:71 and :67; URL preparation is at line52.

Installed React Native0.81.5 initially places an undefined title property in its internal JavaScript wrapper. ReactCommon/jsi/jsi/JSIDynamic.cpp:185-187 explicitly skips undefined object properties, and JavaTurboModule.cpp uses that conversion for ReadableMap. The native ShareModule only sets EXTRA_SUBJECT when content has a title key. Thus the target Android share Intent receives the URL as EXTRA_TEXT (text/plain), without an application-supplied subject/title or attachment. No native patch or additional sharing SDK was required.

The Final APK verifier checks the real release source map, not a separate test-only implementation: the Share call must contain only message:selected.url, the clipboard argument must be selected.url, and message inputs/diagnostics must be absent. Its self-test passed the correct contract and rejected six malformed variants including title, extra options, added newline and different clipboard URL. The packaged Hermes bundle matches the freshly generated release bundle and its sources match current application files byte-for-byte.

## Compression, metadata and privacy preserved

buildPinShareLinks and the privacy/query validator bodies are **byte-identical** to the checkpoint. Exact lz-string1.5.0, query-string compression, %2B handling, shortest-final-link selection, failure/size fallbacks and URL limits remain. No dependency or package-lock change was made.

All eight supported fields remain: **audio, title, podcast, episode, start, end, artwork, episodeUrl**. Optional metadata is retained when available; it is not invented when absent. Public original publisher audio/redirect/query values and original fractional episode-relative bounds remain intact. Private/local/authenticated sources are still rejected, and private notes are not shared. Independent Pins and older Pins recovered from matching caches continue to use the existing metadata recovery logic. No records, file paths, storage schemas/keys or saved user data were changed.

The resulting URL is unchanged by removal of surrounding prose. For the exact public Peptide fixture, both Share and Copy URL now deliver the same591-character original URL, because the valid compressed candidate remains641characters. Typical523-to501, Japanese501-to458 and nested872-to754 fixtures still select compressed URLs. Both raw and compressed UI payloads are tested with all eight fields. Compression status/reason data may still exist internally for tests but is no longer displayed.

## Rich previews, website and favicon

The user reports physical SamsungGalaxyS24+ testing confirmed URL-only GoogleMessages produces a clean clickable artwork preview with successful playback, while extra text exposes the raw URL. This Final implementation reproduces that URL-only payload. This is user-provided evidence about GoogleMessages; it is not a new claim that Codex physically tested the Final APK or that every messaging app renders identically.

Website player, metadata/OpenGraph processing and backward compatibility for previously generated compressed links were not modified. The official teal PodStacker favicon remains at C:/Users/chris/Desktop/Wojo-labs/podstacker-web/src/app/favicon.ico, unchanged SHA-256 **75c498ccadda1001b3030710eddf35bd5ba6089ef8de276bb070a6ba6feae646**. This task did not deploy the website or alter its source.

## Validation results

- **npm test:554passed,0failed,0skipped**. Coverage includes URL-only Android Share, identical clipboard value, no message input/diagnostic UI, exactly two ready actions, all eight fields for compressed and raw forms, codec fallback, private notes/files, unsafe-source rejection, independent/legacy metadata, cancellation/retry, rapid taps, stale preparations, close/back and existing app regressions.
- **npm run typecheck: passed**, strict TypeScript/noEmit.
- **Signed ARM64 release assembly: passed in56seconds**;527tasks,23executed and504up-to-date. Its vital lint report says No issues found.
- **Full :app:lintRelease completed and failed with the same two pre-existing errors and27warnings**, exit1. It reports API33 windowSplashScreenBehavior in android/app/src/main/res/values/styles.xml:12 while minSdk24, and missing POST_NOTIFICATIONS for expo.modules.audio.service.AudioControlsService in the manifest analysis. These native source/resources are unchanged from the checkpoint; this task did not suppress lint or modify unrelated audio/permission configuration. Full lint is not represented as passing. Report: android/app/build/reports/lint-results-release.txt, with XML/HTML alongside it.
- No standalone JavaScript lint script/config exists in this mobile checkout. No lint package was added.
- The APK verifier passed signer/package/ARM64/source-map/Hermes/compression/native clip/clipboard/foreground audio and retained-feature checks, including exact URL-only sharing and omission of undefined title through JSI.
- Complete scoped diff reviewed. Before this report update,218of223checkpointed source files were unchanged. All nine previous APKs are hash-protected and preserved. Native/storage/playback/dependency files and the website favicon remain unchanged.

## Every modified source/document file

- **src/components/SharePinSheet.tsx** — two ready actions, URL-only Share, identical Copy URL, remove personal input/prose/diagnostics and redundant keyboard/Close controls; preserve presentation and lifecycle/error guards.
- **src/lib/pinSharing.ts** — remove unused personal-message builder, limits/error types and display-diagnostic formatter. Preserve URL validation/serialization/compression/selection.
- **tests/share-pin-ui.test.cjs** — replace personal-message behavior with exact one-key/one-argument URL-only checks, all-eight-fields and clipboard consistency; keep applicable lifecycle/privacy/error coverage.
- **tests/pin-sharing.test.cjs** — retain policy/privacy coverage and replace obsolete generated-message expectations with URL-only metadata assertions.
- **tests/pin-sharing-compression.test.cjs** — retain codec/roundtrip/limits/fallback cases and add URL-only eight-field coverage; remove obsolete message and diagnostic formatter assertions.
- **PHASE4_CLEANER_SHARING.md** — this Final implementation/build/validation report; preserve earlier reports as history.

Generated outputs are the requested APK and .local-build/phase4-final-build.log. Checkpoint, full diff, automated-check logs, verifier self-test and signing/bundle evidence are in Temp with podstacker-phase4-final names. Pre-edit checkpoint: C:\Users\chris\AppData\Local\Temp\podstacker-before-phase4-final-20261203-00OmWi.

## Signed Final APK

~~~text
C:\Users\chris\Desktop\Wojo-labs\podstacker4-main\podstacker4-main\.local-build\PodStacker-Phase4-Final.apk
~~~

- Size: **38,333,016bytes**.
- SHA-256: **90d3b5e05d05b12c931e9615a166fc196c3c9bcd8a6e96a75dbbcf2ffc8b5399**.
- Application ID: **com.chris.w726.podstacker**, versionCode **1**, Samsung-compatible ARM64.
- Signing certificate SHA-256: **88f00867f50edbf02bb8d229e0139ed0362c723aef69f798f3714024b2c4686a**, matching previous installed release references.
- Actual packaged Hermes bundle SHA-256: **6f70d77dde961815a247039bf4cede64c24a48519e8b022355d0e46909fb948e**; new bundle and verified source map.
- All nine prior APKs, including Phase3, Phase4 and Fix1, remain unchanged. No new Android permissions. Temporary signing secrets were cleaned.

The APK is saved on the laptop, not hosted at a public Internet URL. Transfer it to the Samsung and install as **Update** over the existing app; do not uninstall the current copy. No phone installation, cloud build, website deployment, commit or push was performed.

## Samsung physical acceptance checklist

1. Update using PodStacker-Phase4-Final.apk. Confirm existing Library, Downloads, Pins and listening progress remain.
2. Open Share Pin for an existing and newly created Pin. Confirm only Share and Copy URL actions, artwork/clip details intact, and no personal-message input or compression diagnostics.
3. Use Share into a test GoogleMessages conversation. Before sending, ensure no automatically inserted prose or separate subject/title. Confirm the clean clickable artwork preview and playback bounds match your successful URL-only test.
4. Use Copy URL and compare it with the shared URL. It must be identical; compressed p= is used only when shorter, otherwise the original format is expected.
5. Test an independent Pin after deletion of its original episode download. Confirm original timestamps and private-note exclusion. Briefly recheck ordinary/background playback and existing settings.

The owner has physically accepted the Final APK on Samsung Galaxy S24+: all seven core phone tests passed, reported December 3, 2026. Codex did not perform those phone tests. Android Phase4 commit and push are now explicitly approved. Facebook/Facebook Messenger testing and the two existing Android lint errors plus 27 warnings remain the pre-release tasks recorded above. No databases, online storage, URL-shortening services, paid dependencies or subscriptions were introduced. **Phase5 remains indefinitely deferred and was not started.**

---

## Earlier Phase4/Fix1 reports — historical

# Phase 4 Fix1 — investigation, Android verification and APK

December 3, 2026. Project: C:/Users/chris/Desktop/Wojo-labs/podstacker4-main/podstacker4-main.

## Finding and correction

The supplied Samsung example does NOT reveal a failed compressor, stale APK or alternate Android sharing path. Its original complete link is **591 characters**; the correctly compressed candidate is **641 characters**, an **8.46% increase**. The existing **not-shorter** branch therefore correctly retains the 591-character original under the approved Phase4 rule. Its URI-codec payload is 601 characters before the outer parameter encoding. Literal plus signs are encoded once as %2B; all final counts include URL encoding and the full endpoint.

The exact pasted URL byte-matches the reconstructed metadata and the original builder output. Its nested Podtrac/Libsyn URL, UUID-like paths, artwork URL and full-precision timestamps are all preserved. LZ-string is not guaranteed to shorten relatively short or opaque metadata; payload and outer-encoding overhead can exceed dictionary savings. Forcing p= for this example would make the link longer.

Fix1 corrects the previously silent/ambiguous selection reporting: Share Pin now displays the selected format and final character counts. For this Pin it reads: **Original link · 591 characters. Compressed: 641 characters; the original is shorter.** Codec failures, outer compressed-URL encoding failures, and website size-limit fallbacks have distinct safe explanations. No raw exception, private URL, source metadata or note is added to these summaries. This is a visibility/diagnostic correction, **not an algorithmic shortening change**. The codec import/version and shorter-only selection are intentionally unchanged.

Only one exact failed-test URL was supplied. The cause for that Pin is proven; the precise cause for the other phone-tested Pin cannot be determined without its metadata. Fix1 makes its actual reason visible. No claim is made that every valid Pin should produce a p= link.

## Shipped and installed APK evidence

The installed Samsung base APK was inspected read-only. Its SHA-256 exactly matches the delivered Phase4 APK: **3bac61f470cbc4682ed498d4bfd59d732e2d04acffc6eccc6a1dcbe6a7a41fcb**. Thus the phone was running the intended Phase4 artifact. No saved app data was read.

The old APK contains executable buildPinShareLinks/buildPinShareUrl, the LZ URI compressor, the p-encoding/limit/length comparison and original fallback. Its extracted Hermes bundle SHA-256 is 44929ffb855d5ac9c98968c59a411471bf8e01be78174a993e4d76f5fd0d30af, identical to that release's generated bundle. The matching release map embeds the Phase4 source and lz-string implementation. The Android manifest disables Expo OTA updates; no OTA-overlay explanation was found. The CommonJS named import executes successfully on Android and is not a proven defect.

Fix1's APK has a new bundle SHA-256 **5c10a55da462825a248d4be39a2b6bac5a9e89a09aec3a4428b1f4e977053645**, identical to the freshly generated release bundle and different from Phase4. Its release source map matches the actual current pinSharing.ts, SharePinSheet.tsx and lz-string source byte-for-byte. All **24 native library/DEX entries** compared against Phase4 are byte-identical. This comparison does not claim resource-archive paths are byte-identical.

## Actual Share and Copy execution paths

- app/(tabs)/pins.tsx:446 and src/components/player/LandscapePlayer.tsx:302 open the same SharePinProvider (app/_layout.tsx:16).
- src/lib/sharePinMetadata.ts:95 reads the current saved Pin and matching Library/episode/download caches; recoverPinShareMetadata at line34 resolves only matching podcastId and episodeId. No records are written. Original source snapshots, independent/deleted-download Pins and older cached Pins feed the same public metadata model.
- src/components/SharePinSheet.tsx:51-53 prepares metadata and calls buildPinShareLinks once for the displayed result. This is one in-memory choice, not a separate Android builder.
- Copy Link uses selected.url at line68; native Share uses buildPinShareMessage and Share.share at lines72-73 with that same URL. Tests cover both compressed and original choices. The fixed explanation is displayed at line105.
- src/lib/pinSharing.ts:203 performs validation-first compression/selection; line248 formats safe diagnostics; line273 retains the normal URL convenience builder; line278 validates the outgoing message and excludes notes.

## Production Android execution — not Node-only

Optimized production bundles were generated with the project's normal Expo native CLI (Android, dev=false, minify=true, hermes-stable), then compiled with the project's Hermes compiler using -O -emit-binary. The entries import the real installed Expo URL/URLSearchParams, exact lz-string1.5.0 and the original/Fix1 sharing modules. The old source was captured before edits.

Both HBC programs were executed on an isolated Android37 x86_64 emulator **and the connected Samsung Galaxy S24+ ARM64** through a small JNI/app_process harness. The Samsung runtime libraries were extracted from the exact installed Phase4 APK. The engine confirms Build=Release, RN0.81.5, bytecode96, debugger disabled and __DEV__=false. It was not Node or a desktop browser executing the codec.

Each original/Fix1 run passes **10 metadata fixtures and five private/malicious URL rejections**: 101 original assertions and 121 Fix1 assertions on each platform. Tests verify final URL choice, query-string roundtrip, exact original audio/artwork/webpage values, fractional timestamps, plus encoding, outgoing message consistency, privacy rejection and safe count-only explanations. Counts match Node and both Android platforms.

No APK was installed on the phone. PodStacker was not launched/stopped/controlled, saved records were not read or changed, and no playback, native chooser, clipboard or messaging action was performed. All scoped temporary Samsung shell-test files were removed; cleanup was confirmed. The owned read-only emulator was shut down without saving a snapshot. **This proves compression and the builder on the production Samsung engine; the new APK's full Share UI still needs physical acceptance testing after installation.**

Reproducible entries, optimized HBC, four platform reports, runtime/source/library hashes and README are retained under **.local-build/hermes-fix1-runtime/**. Runtime source hashes match the release-source-map hashes.

## Actual before/after URL lengths

All values below are final encoded URL characters. The Peptide example is the exact public link supplied by the user. The other five examples are explicitly synthetic realistic public-source metadata, not measured private saved Pins. Before and after selections are intentionally identical: no larger compressed URL is forced. The table and additional fixtures were reproduced on Android.

| Example | Original candidate | Compressed candidate | Phase4 selected | Fix1 selected | Fix1 format |
|---|---:|---:|---:|---:|---|
| Exact Samsung copied link: The Peptide Podcast | 591 | 641 | 591 | 591 | uncompressed |
| Short public clip, no artwork | 160 | 208 | 160 | 160 | uncompressed |
| Typical podcast with artwork and webpage | 523 | 501 | 501 | 501 | compressed |
| Japanese/Unicode public clip | 501 | 458 | 458 | 458 | compressed |
| Long nested public publisher redirect | 872 | 754 | 754 | 754 | compressed |
| Opaque CDN object path, low-compression synthetic case | 593 | 820 | 593 | 593 | uncompressed |

Selected savings: user example0%; short0%; typical4.21%; Japanese8.58%; nested redirect13.53%; opaque0%. The opaque compressed candidate is38.28% larger and is rejected.

## Privacy, metadata, compatibility and previews

The validator and original query-building prefix are byte-identical to Phase4. No storage schemas, keys, migrations, subscriptions, downloads, independent clip files, audio engines, timestamps, notes, playback state, themes or discovery code changed. Original audio/redirect/tracking query values and fractional episode-relative timestamps remain intact. Private/local/authenticated URLs are still rejected before compression. Notes are never read into the outgoing link/message. Compression is not encryption.

Both old snapshot Pins and legacy Pins recovered from matching caches are covered; independent Pins continue to share their original remote source and original episode-relative bounds rather than a local clip. The new exact-link regression exercises both snapshot and legacy recovery with identical results and zero writes. Native Share and Copy Link still receive the identical selected URL.

Read-only live HTTP checks of both original and compressed candidates for the actual user example, typical example and long nested redirect all returned200 with identical Open Graph title, description and artwork. Plus encoding is once-only. No website was changed and no audio was fetched by these checks. The user already confirmed Google Messages previews on Phase4; the Fix1 Messages UI was not retested. Destination apps still choose preview layout/caching.

## Checks and lint limitations

- npm test: **554 passed,0 failed,0 skipped**; all547 previous Phase4 tests retained plus7 new tests.
- npm run typecheck: passed (TypeScript strict/noEmit).
- Android release assembly: passed in1m1s,527 tasks (20executed,507up-to-date). The release's vital lint report says No issues found.
- Full :app:lintRelease was run separately to completion and **fails with two existing errors and27warnings**, exit1. It reports AndroidManifest.xml missing POST_NOTIFICATIONS for expo.modules.audio.service.AudioControlsService, and android/app/src/main/res/values/styles.xml:12 using API33 windowSplashScreenBehavior while minSdk24. These are in untouched native configuration/resources and are outside the sharing correction; no permissions/native configuration were added or lint errors suppressed. The report is android/app/build/reports/lint-results-release.txt (and XML/HTML alongside it). Full lint is not represented as passing.
- No standalone JavaScript lint script/config exists in this checkout; no unrelated lint dependency was installed.
- Complete scoped diff reviewed; privacy prefix preserved, prior source files outside this list unchanged, previous APK hashes preserved. Git reports that this checkout is not a usable work tree, so an equivalent source/hash checkpoint and no-index diff were used without altering Git configuration.

The first build-helper invocation treated an Expo NODE_ENV stderr warning as a PowerShell terminating error. The local helper now explicitly uses production mode and records native exit codes; the subsequent signed assembly succeeded. This did not require application configuration changes.

## Files changed

- **src/lib/pinSharing.ts** — Add a count-only selection explanation and distinguish compressed-URL serialization failure from codec failure. Preserve compressor, validators, query and selection policy.
- **src/components/SharePinSheet.tsx** — Keep the full link result in screen memory and display selected format, final lengths and fallback explanation; Share and Copy still use one identical URL.
- **tests/pin-sharing-compression.test.cjs** — Add exact user-link regression, distinct serialization/codec failures, safe reason/count summaries and size explanations.
- **tests/share-pin-ui.test.cjs** — Assert visible format/counts, safe failures and identical native Share/Copy output.
- **tests/share-pin-metadata.test.cjs** — Verify complete snapshot Pins and older Pins recovered from matching caches produce identical results, without writes.
- **tests/fixtures/pin-sharing-public-peptide-user-link.json** — Exact voluntarily pasted public URL and metadata, with 591/641/601 expected counts. Contains no private notes or user identifiers.
- **PHASE4_CLEANER_SHARING.md** — Prepend this Fix1 investigation/report while preserving the original Phase4 report as history.

Generated outputs, not application sources: the exact requested Fix1 APK and build log under .local-build/, plus the runtime verification directory described above. No dependency was added or changed. No database, URL-shortening service, subscription, paid dependency, cloud service or audio host was introduced.

Pre-edit checkpoint: C:/Users/chris/AppData/Local/Temp/podstacker-before-phase4-fix1-20261203. Source diff, test/typecheck logs, URL matrix, live OG checks, native/DEX comparison and signing/bundle evidence are retained in Temp with podstacker-phase4-fix1 names. Temporary signing secrets were cleaned. WyoLabWorks, other PodStacker copies and the website project were not modified. No commit or push was made.

## Signed Fix1 APK

Full Windows path:

~~~text
C:\Users\chris\Desktop\Wojo-labs\podstacker4-main\podstacker4-main\.local-build\PodStacker-Phase4-Cleaner-Sharing-Fix1.apk
~~~

- Bytes: **38,336,140**.
- APK SHA-256: **e1db42cbc552aac88170874073950d6a958967b028efc9a277b5b49a23a41c66**.
- Application ID: **com.chris.w726.podstacker**, versionCode **1**, Samsung-compatible ARM64.
- Signing certificate SHA-256: **88f00867f50edbf02bb8d229e0139ed0362c723aef69f798f3714024b2c4686a** — matches the installed Phase4/Phase3 release signer. No new Android permissions.
- Prior Phase3 and Phase4 APKs are unchanged: **a1230f79b45fd03d781ae18931903e408aa4230a20ab5d7d86338de878dc3071** and **3bac61f470cbc4682ed498d4bfd59d732e2d04acffc6eccc6a1dcbe6a7a41fcb** respectively.

This is a file saved on the laptop, not a hosted Internet download URL. Transfer it to the Samsung, open it, and choose Update over the existing app; do not uninstall the current copy. A new APK is prepared as requested; nothing was published, submitted to a cloud build or installed on the phone.

## Physical Samsung acceptance checklist

1. Install Fix1 as an update, keeping the current app installed. Confirm existing Library, Downloads, Pins, progress and settings remain.
2. Open Share for the supplied Peptide Pin. Expect Original591/Compressed641 and the shorter-original explanation; an audio= URL is correct for this example. Check both Copy Link and Share.
3. Try other existing/new public Pins. Expect p= only when the displayed compressed final count is smaller; otherwise expect an explained original-link fallback. Ensure both actions use the same link.
4. Share to a test conversation and confirm artwork, title/domain preview, optional personal text and absence of private notes. Verify actual browser playback starts/stops at the original bounds and replay works.
5. Repeat with an independent Pin whose original episode download was deleted. Recheck ordinary podcast/background/Bluetooth playback, capture, Downloads ordering and saved settings.

No further algorithmic fix is justified by the supplied evidence. The other reported Pin's exact fallback reason and the newly built APK's actual chooser/messaging UI remain to be verified physically.

---

## Original Phase 4 report — historical, before Fix1

The following report describes the previous artifact and its earlier test scope; the Fix1 findings and newer checks above supersede it.

# Phase 4 — Cleaner Sharing

Completed December3,2026 (Pacific) in the existing PodStacker Android project. A signed Samsung ARM64 APK is built and verified. The original Phase3 APK is preserved. No website changes, cloud build, publication, phone installation, Git commit or push were performed.

## Implementation

Added exact **lz-string1.5.0**, matching the website's stated implementation. It is pure JavaScript and adds no native module or permission. The only application implementation changed is src/lib/pinSharing.ts; the existing sheet, native Android Share, optional personal message, Copy Link and confirmation use its optimized buildPinShareUrl result without UI redesign.

The shared validator constructs the existing URLSearchParams query with audio, title, podcast, episode, start, end and safe optional artwork/episodeUrl. That serialized QUERY STRING—not JSON—is passed to compressToEncodedURIComponent. Its raw codec result is assigned to a single p parameter with URLSearchParams, once:

~~~text
https://podstacker.app/player?p=COMPRESSED_VALUE
~~~

Literal codec plus signs become %2B in the outer URL and decode back to +. The payload is never pre-encoded/double-encoded as %252B. Inner publisher URL/query values retain their original encoding and tracking information through the roundtrip.

buildPinShareLinks computes both complete encoded candidates. Compression is selected only when its final URL is STRICTLY shorter, compressed payload length is at most4,096 characters, decompressed serialized query is at most16,384 characters and the final link fits the existing16,000-character link limit. Limits use the website's decoded payload/query lengths, while the shorter-choice comparison includes outer URL percent encoding.

Exceptions, empty/invalid codec output, oversized payloads or longer/equal candidates fall back to the original complete validated URL when it fits the existing limit. If neither representation is supported, the existing URL_TOO_LONG error remains. Nothing is truncated or omitted to make a link shorter. A valid compressed representation can rescue a raw URL just above16,000 when the query and compressed payload still satisfy the website limits. buildUncompressedPinShareUrl explicitly preserves the old link format; buildPinShareMessage accepts the selected link and legitimate legacy originals, and rejects mismatched links.

## Playback, backward compatibility and privacy

Publisher audio, original episode-relative fractional start/end timestamps, optional artwork and episode webpage are preserved. Independent clip URIs, zero-based clip positions, listening progress, notes and device identifiers do not enter the payload. Existing snapshot recovery still permits sharing an independent Pin after original download/Library deletion. No Pin/audio files, storage keys, database schemas, migrations, subscriptions, downloads, ordering, Stacks or settings were changed.

The Phase3 URL/text/privacy validator block is byte-identical. Validation runs BEFORE compression or fallback. Existing checks for private/authenticated feeds, credentials/tokens, private/local addresses, unsafe schemes, nested encoded URLs and sensitive query values remain intact. Existing HTTPS verification/tracking behavior is unchanged. **Compression is not encryption**: anyone with the link can decode its metadata, and the existing public-sharing notice remains. Compression is not used as a privacy bypass or an excuse to drop information. Phase3's limits on recognizing arbitrary opaque private tokens/DNS ownership remain; no new universal privacy claim is made.

Old shared links continue to use the website's original route contract. No database, external shortener, cloud user storage, audio host/proxy, paid service, image attachment, audiogram, generated video or custom preview image was introduced. No Audiobooks, Local Podcasts/Near Me, app-testing-fixes list, player, background audio, Bluetooth or landscape layout code was modified.

## Website and rich-preview compatibility

Read-only inspection of the deployed public website confirmed p handling, LZ URI-component decompression, query-string parsing, 4,096 payload/16,384 query limits and fallback support for original links. Synthetic raw and compressed inputs returned HTTP200 with equivalent dynamic Open Graph metadata. Actual app-generated compressed examples for typical metadata, Japanese/emoji and nested publisher redirects returned the correct live titles/descriptions. Those examples contained literal+ in the compressed payload; %2B outer encoding worked without double encoding.

The app continues to send text and the selected link through Android's chooser. Compatible platforms may generate previews from the website metadata. PodStacker cannot force Facebook, Messenger, SMS or email clients to hide the raw URL, accept a caption, use a particular card design or refresh their cached previews.

## Actual URL-length comparisons

All examples below are clearly SYNTHETIC but realistic public-source fixtures; no private user Pin or feed was used. Counts are complete, final encoded URL characters. Savings compare the SELECTED URL with the original.

| Example | Original | Compressed candidate | Selected | Reduction |
| --- | ---: | ---: | --- | ---: |
| Short public clip | 160 | 208 | 160 (uncompressed) | 0.00% |
| Typical metadata + artwork/webpage | 523 | 501 | 501 (compressed) | 4.21% |
| Japanese/Unicode | 501 | 458 | 458 (compressed) | 8.58% |
| Long nested publisher redirect | 872 | 754 | 754 (compressed) | 13.53% |
| Opaque CDN path | 593 | 820 | 593 (uncompressed) | 0.00% |

Compression is not always shorter: the short example's candidate is30% longer and the opaque CDN example's candidate is38.28% longer, so their originals are retained. No claim of universal shortening is made. Raw sample links, roundtrips and measurements are retained in Temp/phase4-url-length-comparisons-20261203.json; live public metadata evidence is in Temp/podstacker-phase4-selected-live-previews-20261203.json and Temp/podstacker-phase4-public-contract-20261203/report.json.

## Validation

- Full existing/new automated suite: **547/547 passed**,0 failures.
- TypeScript: npm run typecheck passed.
- Core tests:53/53, including all retained Phase3 security cases, on Node URL and the actual installed Expo URL/URLSearchParams implementation. Tests run without Buffer/atob dependencies.
- Website contract tests:8/8, including live-accepted golden vector, query-string serialization, Unicode, +/%2B and exact inclusive limits.
- Existing independent/deleted-download/legacy Pin metadata tests remain; native Share and Copy Link integration explicitly assert identical selected URLs in both compressed and uncompressed cases.
- Codec failures, nonstring/empty/invalid results, increased/equal length, raw-link fallback/rescue, payload/query limits and privacy-before-codec are tested with synthetic data.
- No standalone JavaScript lint script/config exists; no unrelated lint dependency was introduced. Android release lint tasks completed in the successful build.
- Final existing local Android :app:assembleRelease ARM64 build succeeded in1m12s;527 tasks. No application ID or persistent signing configuration changed.
- Signed APK verification passed: same Phase3 package/certificate/version compatibility, ARM64, no new Android permissions, actual old native clip/Clipboard registrations, retained native background/audio crash guards and all Phase3 feature markers. Complete Hermes string table and actual Phase4 selection/legacy/compressor functions are in the APK.

Tests exercised the installed Expo JavaScript URL implementation with lz-string on Node and the release was compiled into Hermes bytecode. A standalone Windows Hermes runtime is not installed (the bundled hermesc is compiler-only), so true on-phone Hermes execution is NOT claimed. Physical Phase4 playback, chooser apps and external rich-preview rendering remain unverified; the checklist below covers them. The user reports Phase3 was already installed/tested successfully, but Codex did not perform these new Phase4 phone tests.

## Signed APK

Exact finished file:

~~~text
C:\Users\chris\Desktop\Wojo-labs\podstacker4-main\podstacker4-main\.local-build\PodStacker-Phase4-Cleaner-Sharing.apk
~~~

- Size:38,334,968 bytes.
- Application ID:com.chris.w726.podstacker; versionCode:1; ARM64:true.
- Same signing certificate as Phase3:SHA-256 88f00867f50edbf02bb8d229e0139ed0362c723aef69f798f3714024b2c4686a.
- Phase4 APK SHA-256:3bac61f470cbc4682ed498d4bfd59d732e2d04acffc6eccc6a1dcbe6a7a41fcb.
- Phase3 APK remains at .local-build/PodStacker-Phase3-Shareable-Pins.apk, unchanged SHA-256:a1230f79b45fd03d781ae18931903e408aa4230a20ab5d7d86338de878dc3071.

This is a locally saved, installable Samsung release APK, not an Internet download URL or a .localtest package. Transfer it to the Samsung's Downloads folder through USB/file transfer or another trusted method, open it in My Files and choose Update. Keep the current app installed to retain its data; do not uninstall it to bypass a signing/version error. Temporary local signing secrets were cleaned after the build. No phone installation or cloud submission was run here.

## Physical Galaxy S24+ and messaging checklist

1. Install this APK as an update over the tested Phase3 app. Confirm Library, Downloads, Pins, independent clips, progress, themes and settings remain.
2. Share a public Pin likely to compress: verify native Share and Copy Link produce exactly the same p link and preserve the personal message while excluding notes.
3. Paste the full URL into a text field. Verify literal codec+ is encoded as %2B and not %252B. Open it in a browser or on another device without PodStacker.
4. Confirm original fractional start/end boundaries, automatic end-stop and replay. Repeat for an independent Pin after deleting its original download.
5. Try a short or opaque source where raw is shorter. Confirm a normal original link is retained and still plays correctly; no metadata disappears.
6. Share through SMS, Facebook, Messenger and email to yourself/test recipients. Observe their own preview/link behavior; no specific preview or hidden-URL design is guaranteed. Test Japanese/emoji and nested public tracking links.
7. Confirm private/authenticated/local/invalid and oversized data still fail safely, with playback continuing and saved Pin data untouched.
8. Recheck normal podcast/background/Bluetooth/Pin queue and clip bounds, editing/deletion, Downloads/Library order, landscape, Stacks' current behavior and Audiobooks. Those implementations were not changed.

## Files changed

- [package-lock.json](package-lock.json) — Lock that dependency only.
- [package.json](package.json) — Add exact lz-string1.5.0; no other package versions changed.
- [src/lib/pinSharing.ts](src/lib/pinSharing.ts) — Reuse validated parameter serialization; choose a shorter, bounded compressed query-string URL or the complete original URL; retain legacy builder and message validation.
- [tests/phase4-website-contract.test.cjs](tests/phase4-website-contract.test.cjs) — Offline deployed-compatible golden vector, query-string contract, literal+encoding and inclusive website limits.
- [tests/pin-sharing-compression.test.cjs](tests/pin-sharing-compression.test.cjs) — Codec roundtrips, plus/Unicode encoding, shorter/equal/longer selection, original timestamps, failure fallback, privacy-before-codec and exact size limits on Node/installedExpo.
- [tests/pin-sharing.test.cjs](tests/pin-sharing.test.cjs) — Retain all Phase3 privacy/security cases while inspecting optimized payload semantics and the explicit legacy format.
- [tests/share-pin-metadata.test.cjs](tests/share-pin-metadata.test.cjs) — Retain independent/deleted-download/legacy metadata regression checks after unpacking compressed links.
- [tests/share-pin-ui.test.cjs](tests/share-pin-ui.test.cjs) — Retain native-share/clipboard checks and assert both use the identical selected URL for compressed and raw cases.
- [PHASE4_CLEANER_SHARING.md](PHASE4_CLEANER_SHARING.md) — This implementation, dependency/file inventory, measurements, validation, signing/APK evidence and phone checklist.

Pre-edit source checkpoint:C:/Users/chris/AppData/Local/Temp/podstacker-before-phase4-pins-20261203. All prior uncommitted source work was preserved. Only the designated PodStacker project and task files in Temp were written; WyoLabWorks, other PodStacker copies and the website project were not modified. There is no implementation/build blocker; actual Phase4 device acceptance and external-app preview behavior remain for physical testing. No commit/push was made.
