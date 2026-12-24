# Real player CI smoke

The `web-player-smoke` job builds production Next output; the macOS candidate job drives its existing sealed synthetic Electron package through owned loopback CDP. Neither runs on the shared QA Mac. Commands:

```
pnpm test:qa-fixtures
pnpm test:player-smoke web /absolute/web-bundle
pnpm test:player-smoke native /absolute/native-bundle /absolute/Wadi.app/Contents/MacOS/Wadi
```

Local GUI runs require the assigned physical QA slot. Native execution requires macOS arm64, prior finished app/media CPU and deep/strict signature checks, plus archive checksums. The driver verifies source bundle hashes and the launched app's embedded revision and production module bytes. It does not run the rejected raw development Electron runtime or bypass signatures/security. All data/cache/server/CDP processes are owned and cleaned up. The very first check waits, for up to 15 seconds, while the app is still moving from its start page to the player. After that there are no retries: the first failure remains failing, with evidence uploaded even when the command fails.

Synthetic fixture contract `tones-v2-440-880-660`: 120-second generated bars, English/default440 Hz, Japanese880 Hz, and English alternate660 Hz. The extra same-language track detects option locking. English/French SRT text is exactly ENGLISH QA CAPTION / FRENCH QA CAPTION; the alternative English caption has distinct text. Two playable URLs carry exact `token=synthetic-only&source=1|2` queries. Web and native use the same generator and API routes. Unexpected API paths/methods/progress shapes fail and are recorded. Loopback-only control endpoints hold/release responses or force HTTP errors deterministically.

Real pointer/keyboard actions select/reopen/check menus. A test-only Web Audio observer measures the decoded output of the HTML video element, the same way for web and native. It never supplies audio, sets selection, or replaces playback handlers. Observation resumes on an actual UI gesture. All evaluated observation/negative-check functions use passive CDP userGesture:false, because Playwright evaluate otherwise manufactures transient activation. This is decoded output evidence, not physical speakers. The native wrapper mocks session authentication only after the production trusted-frame check. Main, preload, media, clipboard, permissions and renderer modules remain real.

Clipboard success compares only the known synthetic URL after real UI copy, including keyboard Enter after source replacement/reload and the exact reopened source after Back. Native reads use runner `pbpaste`, with no new production read bridge. A no-gesture call must reject and leave the known clipboard unchanged. The web-only injected write failure checks fallback presentation separately; native denial presentation also has existing component unit coverage, but physical OS denial is not claimed.

Evidence: per-phase results/timing/screenshots, source/module identity, graph frequency/dB samples, selected-state assertions, console/page/network errors, fixture request/write logs, complete native process logs and a Playwright trace. Failures stay failing; archive names include SHA and run attempt, retaining earlier failed attempts. The exercised subtitle HTTP failure is retained. The test-only entry records actual media start/stop IDs and outcomes, delegates to the original trusted production handler and rethrows every rejection. A cancellation diagnostic is retained only when the same start ID was explicitly stopped during a navigation that subsequently proved decoded output, resume and clipboard. It matches one original Electron error per cancelled ID; active or uncorrelated media/IPC/page errors fail.

Pilot budgets are provisional: <=4 minutes for the separate Chromium job including setup/build; <=90 seconds added native smoke, excluding the already-existing fixture/package steps. Actual GitHub step/job timings determine whether these hold. Windows/Linux native GUI, physical speakers, native OS write denial, real PKCE/providers, episode/title-switch and movie detail redesign, and installed/notarized release behavior are not covered by this initial smoke. Add title/episode fixtures with the separately approved detail UX work.

The first real Mac pilot exposed playbackRate resetting to 1 after HLS attachment while the speed control still showed 1.25x. The focused hook correction synchronizes defaultPlaybackRate and playbackRate; a load-reset regression fails on released main and passes with the fix. The smoke retains the real property assertion. CDP Escape does not operate Chromium browser-level fullscreen accelerators; fullscreen exit uses Wadi’s real F shortcut, while menu Escape is checked separately.

A subsequent native reload exposed initial source arrival clearing an already restored non-default audio preference. The hook now retains that preference for its first launch, while later source/header changes still clear stale track IDs. A deferred-source regression fails before the fix and passes afterward; native reload and Back/reopen measure Japanese output as well as checking its menu state. Back also requires a fresh progress write after prior writes are cleared.

## Formats and faults in the web player

`web-formats.mjs` plays generated clips through a built web bundle in headless Chromium or WebKit. They come from a loopback host standing in for a provider: on another origin, with or without permission for web pages and byte ranges, and able to drop, stall or go away. It covers containers, codecs, several sound tracks, subtitles inside the file (SRT, ASS with signs, compressed) through jumps, and what happens when repackaging for them goes wrong, a film whose sound cannot be played, seeks, a long film read a little at a time, a buffer that is full, quick jumps, quiet and missing sound, lost and stalled connections, and being offline. It runs by hand and takes about a minute for each browser; CI runs only the smoke above.

```
bash scripts/player-smoke/web-clips.sh /absolute/empty-folder
node scripts/player-smoke/web-formats.mjs /absolute/web-bundle /absolute/clips chromium
node scripts/player-smoke/web-formats.mjs /absolute/web-bundle /absolute/clips webkit "dolby"
```

Chromium runs as the full browser in its new headless mode, because the headless shell has no HEVC. `CHROMIUM_PATH` points to another build. Playwright's WebKit on a Mac shares its media code with Safari, but it is not an iPhone: hardware limits, the managed media source, power saving, inline playback, the lock screen and picture in picture there need a real one.
