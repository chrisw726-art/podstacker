# PODSTACKER DESIGN IMPLEMENTATION TODO

Last Updated: December 3, 2026

---

## Current release status — Phase4 sharing ACCEPTED

- [x] **Phase4 Final accepted December 3, 2026**: owner-reported Samsung Galaxy S24+ physical acceptance, all seven core phone tests passed. Codex did not perform those seven tests.
- [x] The accepted Final APK and all previous APKs are preserved; no new APK or functionality change is required for acceptance documentation.
- Android Phase4 changes are approved for commit and push; final commit IDs are reported with delivery.
- [x] Website favicon remains a separate delivery: commit **5353d5877c67fcb2e9362688d48b63e1f5402229**; [successful verified Vercel deployment](https://vercel.com/chrisw726-arts-projects/podstacker-web/5gJ2fydA12SSBXSrWMaJCSS6cTGf).

### Outstanding before public release

- [ ] Facebook: before public release, test URL-only sharing, artwork/title/domain preview, clickable playback and original clip bounds on real receiving devices. Testing is intentionally deferred and was not part of Phase4 core acceptance.
- [ ] Facebook Messenger: perform the corresponding real-device URL-only share/preview/playback tests before public release. Testing is intentionally deferred; do not represent it as completed.
- [ ] Android lint NewApi: review/remediate android/app/src/main/res/values/styles.xml:12 (android:windowSplashScreenBehavior requires API33 while minSdk24), then rerun full release lint.
- [ ] Android lint NotificationPermission: review/remediate the POST_NOTIFICATIONS finding for expo.modules.audio.service.AudioControlsService in AndroidManifest.xml analysis, preserving existing media/background behavior, then rerun full release lint.
- [ ] Android lint warnings: triage all 27 existing warnings, fix actionable findings or record an explicit pre-release disposition, and rerun the full check. Full lint currently has 2 errors and 27 warnings; do not describe it as passing.

**Phase5 (short links and online storage): indefinitely deferred, not started.** The older design-roadmap phase headings below are historical and do not authorize beginning Phase5 or unrelated work.

---

## 🧠 CORE PRODUCT RULES (LOCKED)

- Pins are **first-class artifacts**, not timestamps.
- Deleting an episode must **NOT silently delete pins**.
- Pins may **outlive their source episode**.
- Near-term: pins reference episode audio.
- Long-term: pins may **optionally retain their own audio clips**.
- Goal direction: pins become **self-contained playable media objects**.
- If copyright or platform policy conflicts arise, clip retention will be disabled.

---

## PHASE 1: CRITICAL PLAYER SYSTEM (FOUNDATION)

### 1.1 Clip-Aware Player Engine
- [x] Player supports full episode playback
- [x] Player supports pin (clip) playback
- [x] Clip-relative progress
- [x] Stops at pin end
- [x] Auto-advance between pins
- [x] Pins treated as first-class playable objects
- [x] Mini player adapts behavior for pins

---

## PHASE 2: PIN SYSTEM CORE

### 2.1 Pin Capture Engine
- [x] Start pin capture
- [x] End pin capture
- [x] Save pin modal appears
- [x] Pins persist to storage
- [x] Pins playable from Pins tab
- [x] Pins control mini player

### 2.2 Pin Filing Moment (Save Window)
- [x] Filing-style save window
- [x] Primary "moment name" field
- [x] Default auto-generated title
- [x] Context block (episode, podcast, time)
- [x] Optional Notes field
- [x] Visual affordance for editing (focus, cursor)
- [x] Low-friction save flow

---

## PHASE 3: PINS AS ARTIFACTS

### 3.1 Pins Tab as Collection Space
- [ ] Pin cells reflect "named artifact" identity
- [ ] Show moment name as primary line
- [ ] Show partial notes preview
- [ ] Expand to reveal full notes
- [ ] Clear source context per pin
- [ ] Prepare UI for "source missing" state

### 3.2 Episode Deletion Rules
- [ ] Deleting episode does NOT delete pins
- [ ] Pins survive missing source audio
- [ ] Pins show "source not downloaded" state
- [ ] Safe relinking if episode is re-downloaded

---

## PHASE 4: SUBTLE PIN VISIBILITY (PORTRAIT)

### 4.1 Episode Indicators
- [ ] Downloaded episodes with pins show subtle 📌 indicator
- [ ] No timeline clutter in portrait playback
- [ ] Pins remain a power feature, not the center

---

## PHASE 5: LANDSCAPE CONSOLE (WHERE PINS BECOME VISUAL)

### 5.1 Now Playing Console Surface
- [ ] Landscape-only playback surface
- [ ] Episode track separate from progress bar
- [ ] Pin tracks layered visually
- [ ] Stacks visualized spatially
- [ ] Console never resets playback

---

## PHASE 6: PIN AUDIO RETENTION (FUTURE DIRECTION)

⚠️ This phase is **intentionally deferred**  
⚠️ Architecture should quietly prepare for it

### 6.1 Pin Audio Independence
- [ ] Optional "retain audio for this pin"
- [ ] Clip audio extracted to app storage
- [ ] Pin playable without full episode
- [ ] Storage footprint optimized
- [ ] Clear user messaging

### 6.2 Legal / Platform Review
- [ ] Confirm personal-use allowance
- [ ] Confirm distribution boundaries
- [ ] Disable if policy conflict exists

---

## PHASE 7: STACKS (BUILT ON ARTIFACT PINS)

- [ ] Stack builder UI
- [ ] Pin chaining
- [ ] Stack playback engine
- [ ] Stacks as personal audio constructs
- [ ] Stacks remain local-first

---

## IMPLEMENTATION ORDER (REALISTIC)

1. [x] Core clip engine
2. [x] Pin capture flow
3. [x] Filing-style save window
4. [ ] Pins tab artifact redesign
5. [ ] Pin survival rules
6. [ ] Episode pin indicators
7. [ ] Landscape console
8. [ ] Pin audio retention (if allowed)
9. [ ] Stack system

---

## DESIGN NORTH STAR

PodStacker is not a podcast app with bookmarks.  
It is a **personal audio knowledge system**.

Episodes are consumables.  
Pins are artifacts.  
Stacks become compositions.

---
