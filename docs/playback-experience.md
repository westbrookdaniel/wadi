# Playback defaults and source controls

Movie details always show the full stream list with a **Source filter** above it; choosing a stream starts playback directly. Series details first offer season/episode pickers, then show the selected episode and its streams, with **Back** returning to episode selection. Legacy skip-selection settings do not bypass movie details. Settings → **Playback** has the everyday choices, including three picture presets; **Fine tuning** under it holds every option: source ranking, quality limits, recovery, next-episode preparation and watch-progress thresholds. A preset only fills in the options it controls, so both pages always show the same values.

Streams from each addon appear independently as they arrive. Existing rows remain available during a refresh; successful addon results replace that addon's rows, while failed addons retain their previous results. Each addon has a ten-second request timeout. A non-blocking failure message names the addon/provider and gives a reason when known, with **Retry** for that addon. Other providers' results remain usable.

The built-in player's **Copy stream link** icon button copies the current source URL, including its query parameters, during normal playback. If clipboard access fails, a selectable link is shown for manual copying. Web Chromecast playback remains available for directly supported URLs; while connected, Wadi offers pause/play, seek, volume/mute and subtitles. Playback-speed and audio-track selection are available for local playback only.

Signed-in viewers save defaults to their active **profile**, synced across sessions and devices. A profile without saved defaults inherits the existing device defaults until its first change; **Use this device’s defaults** in Fine tuning removes the profile override. Existing device preferences are retained. Subtitle appearance and the skip-intros choice also follow the profile. A profile that never changed them keeps this device’s earlier subtitle appearance and the account’s earlier skip choice. Conversion, external-player defaults and title overrides retain their existing device scope. Source/codec reliability and release-family history are scoped to profile and device, because playback support and provider reliability differ between devices.

## Quality and recovery

The built-in player's **Quality & sources** dialog is available on web, desktop and TV. It offers **Auto** and available resolutions that satisfy the profile's automatic-selection rules, plus the complete source list for manual choice. **Auto** ranks sources; it does not continuously adapt to bandwidth. Changing quality switches addon files, briefly reloads playback, and preserves the exact position and pause state. Different edits can have different timelines, audio and subtitle timing. **Buffering? Try a smaller source** chooses an available source with a lower reported resolution or size.

Automatic recovery is on by default. It responds to decoder errors and initial startup exceeding the configured wait limit (30 seconds by default), trying at most two alternate matching sources by default. Each URL is tried once per episode; retry limits are not reset by source switches. Established desktop seeks/conversion are excluded from the startup timeout. When nothing is left to try, a failure screen lists each source with a short reason, offers to try them again or open another player, and shows up to three untried sources. A problem on this computer, such as no connection or no disk space, goes straight to that screen without trying other sources. An explicit quality choice limits automatic recovery to that resolution. Opening the source chooser suspends automatic recovery. Source changes and recovery are disabled while casting; the receiver's playback is left intact.

When a source fails, its reason is listed in **Quality & sources** for the rest of the episode, with provider links removed. On desktop and web, a source that returns a clip of 30 seconds or less while advertising a full-size or uncached file is treated as failed. Turn this off with **Skip provider notices** under Settings → App and player.

## Opening and waiting

From choosing a source to its first frame there is one opening screen: artwork, logo or title, the saved position, the source and **Change**. It stays in place while settings, the player, the resume position and the source load, and its progress bar and Back button sit where the player's own will appear. It shows no status text for three seconds, then one short line. Automatic recovery reports in the same place immediately, for example "MediaFusion didn't respond, so we're trying Comet". The error panel appears only when Wadi has stopped trying by itself.

After an episode's first frame, the opening screen does not return. Unbuffered seeks, audio changes and source switches keep the last frame, a small spinner and the controls on screen. The held frame is dropped on a new episode, a failure or leaving the player.

Browser autoplay restrictions may still require pressing Play. An HTTP URL alone is never described as guaranteed browser-playable. The browser-friendly preference gives H.264 an advisory ranking bonus; it is not a codec-support probe. No adaptive HLS ladder, web transcoding service, video proxy or new media infrastructure is added.

## Next episodes and learning

With autoplay and preparation enabled, available sources for the immediate released next episode are fetched once near the end of playback, no earlier than halfway through. The preparation window accounts for configured countdown timing. It fetches metadata only, and never opens a second desktop conversion or downloads the next video. The existing cancellable countdown and manual fallback remain available.

Successful playback can prefer the provider's `bingeGroup` release family across a season. The player remembers explicit season opt-outs on this device. Matching families remain subject to quality, size and exclusion rules. Source learning records provider/codec success after ten seconds of advancing playback and failures, with bounded seven-day results; it does not persist stream URLs or filenames. **Clear playback learning** removes this profile's local learning and season choices.

## Deployment and verification

Production deploys apply the schema: the additive `user_settings.auto_playback_json` column stores profile defaults. Existing rows default to an empty override, and account exports include the new column. Explicit profile paths check ownership, so a delayed save cannot target a newly selected profile.

Frontend tests cover position/pause preservation, retry bounds, stale decoder errors, startup timeouts, profile cache isolation, late saves, quality selection and next-episode prefetch. API tests use disposable Postgres schemas to verify authentication, ownership, profile/session isolation, validation, reset and account export. The browser QA fixture supports profile-default saves and multiple synthetic sources; its generated video bytes do not prove live-provider compatibility.
