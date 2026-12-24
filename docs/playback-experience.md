# Playback defaults and source controls

A film's page always shows the full list of sources, with a chip for each addon above it; choosing a source starts playback directly. A show's page lists its episodes, and choosing one slides its sources in over them. **Back to episodes** returns to the same place in the list. See [Film and show pages](episode-tracking.md#film-and-show-pages). Legacy skip-selection settings do not bypass a film's page. Settings → **Playback** has the everyday choices, including three picture presets; **Fine tuning** under it holds every option: source ranking, quality limits, recovery, next-episode preparation and watch-progress thresholds. A preset only fills in the options it controls, so both pages always show the same values.

Sources from each addon appear independently as they arrive, without moving the row under the pointer or the focused row. Existing rows remain available during a refresh; successful addon results replace that addon's rows, while failed addons retain their previous results. Each addon has a ten-second request timeout. The addon's chip turns into **Retry**, and the reason is under the list when known. Other providers' results remain usable.

The built-in player's **Copy link** button copies the current source URL, including its query parameters, during normal playback. If clipboard access fails, a selectable link is shown for manual copying.

Signed-in viewers save defaults to their active **profile**, synced across sessions and devices. A profile without saved defaults inherits the existing device defaults until its first change; **Use this device’s defaults** in Fine tuning removes the profile override. Existing device preferences are retained. Subtitle appearance and the skip-intros choice also follow the profile. A profile that never changed them keeps this device’s earlier subtitle appearance and the account’s earlier skip choice. Conversion, external-player defaults and title overrides retain their existing device scope. Source/codec reliability and release-family history are scoped to profile and device, because playback support and provider reliability differ between devices.

## The list of sources

The best match comes first, then the rest by resolution. A row shows only what the addon said about the source: picture, sound, languages and size. Why the first one was picked is said to screen readers only. Its raw names and **Copy link** are behind the details button.

Wadi works out whether a source starts right away from what common addons write in its name and description. `apps/frontend/src/features/media/detail/starts-right-away.ts` lists the markers. A source is ready, has to download first, or unknown. Only the second kind is called out, in **Need to download first**. A marker typed under **How to spot them** in Fine tuning replaces all of this. **Only use sources that start right away** still allows unknown sources from an addon that never says either way, after ready ones. Sources outside the profile's rules are under **Hidden by your rules** and can still be played.

A pick doesn't wait for every addon. Wadi picks at once when a ready source meets every preference, or when all addons have answered. Otherwise it waits 4 seconds after the first usable source, or 12 when the best so far is clearly worse than asked for. Only the picked source's link is opened, because opening one can start a download at the provider.

## Quality and recovery

**Sources** in the built-in player opens beside the video, or as a bottom sheet on phones, and the video keeps playing. It offers **Auto** and available resolutions that satisfy the profile's automatic-selection rules, plus the complete source list for manual choice. **Auto** ranks sources; it does not continuously adapt to bandwidth. Changing quality switches addon files, briefly reloads playback, and preserves the exact position and pause state. Different edits can have different timelines, audio and subtitle timing. **Something wrong?** suggests a source for each common problem and says what it would change to: one with a lower resolution or size for buffering, one whose sound is more likely to play here when there is none (first in the list when Wadi knows this device can't play the sound), one in the language someone wants, and another release when subtitles are out of sync. A suggestion is left out when no source would help.

**Audio & subtitles** is one button in the player and opens in the same place, with a tab for each. Only one of Sources and this is open at a time.

- **Subtitles** lists one row for each language: what the viewer chose or prefers, this device's language, the audio's language and English first, and the rest under **All languages**. A language with several tracks opens to show each one and where it's from.
- Text subtitles inside an MKV or WebM file work on desktop and web alike, and those inside an MP4 on desktop only. Subtitles stored as pictures are named but can't be shown. Styled ones show as plain words, without drawings. On the web, a provider that keeps web pages from reading the file also keeps its subtitles.
- Which track is on follows one order. Something picked by hand for this video wins, then what was picked for the title, then the preferred language, then English when the audio is in another known language. Off stays off. Signs-only and commentary tracks are never picked as full subtitles.
- A file that doesn't load within 20 seconds, is over 10 MB or has no lines is marked, and the next track in the same language is tried. A short message appears only when none of them work. Pressing a marked track tries it again.
- **Out of sync?** moves the words in steps of 0.1 or 0.5 seconds. The change is remembered for that subtitle file with that episode and release, and never carries over to another.
- **Audio** remembers a language and a kind, such as commentary, for the title. The exact track is reused only for the same file. Without a choice, the profile's **Audio language** picks the track. A track the browser can't play is said so once, the one before plays on, and the choice isn't kept.
- An iPhone's own fullscreen shows the same subtitles, moved by the same amount. Their style is the phone's.
- **From another source** ends each tab with the languages this file lacks and other matching sources say they have, one source for each. They appear once every addon has answered. Pressing one changes to that source at the same place and asks for the language. A camera copy is only offered for a language nothing better has. Sources that only say "dual audio" or "multi-subs" are **Several languages**. A source with subtitles is left out when it's known not to have the sound being heard. If the language isn't in the file after all, a short message says so, the old choice comes back, and that source isn't offered for it again. The old choice also comes back when the first source has to take over again, or when someone leaves before the language turned up. Signs-only and commentary tracks don't count as having a language.
- **Subtitle style** changes size, look, colour, position and font for this title, shown on the video straight away. Only what was changed stops following the viewer's settings. Exact outline and background values are in Settings → Subtitles.
- **Use my defaults** appears once something was chosen for the title, and forgets all of it, including speed.

Automatic recovery is on by default. It responds to decoder errors and initial startup exceeding the configured wait limit (30 seconds by default), trying at most two alternate matching sources by default. Each URL is tried once per episode; retry limits are not reset by source switches. Established desktop seeks/conversion are excluded from the startup timeout. When nothing is left to try, a failure screen lists each source with a short reason, offers to try them again or open another player, and shows up to three untried sources. A problem on this computer, such as no connection or no disk space, goes straight to that screen without trying other sources. An explicit quality choice limits automatic recovery to that resolution. Opening the source chooser suspends automatic recovery.

When a source fails, its reason is listed in **Sources** for the rest of the episode, with provider links removed. On desktop and web, a source that returns a clip of 30 seconds or less while advertising a full-size or uncached file is treated as failed. Turn this off with **Skip provider notices** under Settings → App and player.

## Opening and waiting

From choosing a source to its first frame there is one opening screen: artwork, logo or title, the saved position, the source and **Change**. It stays in place while settings, the player, the resume position and the source load, and its progress bar and Back button sit where the player's own will appear. It shows no status text for three seconds, then one short line. Automatic recovery reports in the same place immediately, for example "MediaFusion didn't respond, so we're trying Comet". The error panel appears only when Wadi has stopped trying by itself.

After an episode's first frame, the opening screen does not return. Unbuffered seeks, audio changes and source switches keep the last frame, a small spinner and the controls on screen. The held frame is dropped on a new episode, a failure or leaving the player.

A browser that wants a press before it plays sound shows the first frame with Play, not an error. An HTTP URL alone is never described as guaranteed browser-playable. The browser-friendly preference gives H.264 an advisory ranking bonus; it is not a codec-support probe. No adaptive HLS ladder, web transcoding service, video proxy or new media infrastructure is added.

## Lost connections

Desktop and web behave the same. What is already loaded plays on while Wadi reconnects, and "Connection lost. Reconnecting…" shows when it runs out. After 15 seconds without an answer Wadi opens the source again at the same position, at most twice a minute, and then the source counts as failed. Without any network the screen says "You're offline" and playback carries on by itself once it is back. A paused video keeps its picture, and its source is opened again on Play or a seek.

A source whose sound can't be played counts as failed, so recovery moves on instead of playing a silent film. A web browser can't tell that apart from a film that never had sound. Choosing such a source again, or **Try again**, plays it with a note that it has no sound.

In a web browser, a source whose usual language can't be played also counts as failed, even when another language would play, because the next source may well have the right one. Choosing it again, or **Try again**, plays the other language with a note.

Once a source has failed in the web player and nothing takes its place, Wadi closes its connections. While a file is repackaged it uses at most two at a time.

## Next episodes and learning

With autoplay and preparation enabled, available sources for the immediate released next episode are fetched once near the end of playback, no earlier than halfway through. The preparation window accounts for configured countdown timing. It fetches metadata only, and never opens a second desktop conversion or downloads the next video. The existing cancellable countdown and manual fallback remain available.

When nobody has touched anything for three hours, "Are you still watching?" takes the place of the countdown. `player/still-watching.ts` holds the one clock, for episodes and channels alike. It is wall time, so sleep counts, and it lives outside React because the player is rebuilt for each episode and programme. Pointer, wheel and key events restart it, and so does a pause that comes from a media key or a lock screen. A mouse has to move 10 pixels within a second, because browsers also report moves for a resting one, and a key that is only held down does not count. The question only comes when something would start by itself: with an early countdown it waits for the end, and nothing is looked up in advance if the question is due. No source is requested until it is answered. **Ask if you're still watching** in Fine tuning turns it off.

Successful playback can prefer the provider's `bingeGroup` release family across a season. The player remembers explicit season opt-outs on this device. Matching families remain subject to quality, size and exclusion rules. Source learning records provider/codec success after ten seconds of advancing playback and failures, with bounded seven-day results; it does not persist stream URLs or filenames. **Clear playback learning** removes this profile's local learning and season choices.

## Deployment and verification

Production deploys apply the schema: the additive `user_settings.auto_playback_json` column stores profile defaults. Existing rows default to an empty override, and account exports include the new column. Explicit profile paths check ownership, so a delayed save cannot target a newly selected profile.

Frontend tests cover position/pause preservation, retry bounds, stale decoder errors, startup timeouts, profile cache isolation, late saves, quality selection and next-episode prefetch. API tests use disposable Postgres schemas to verify authentication, ownership, profile/session isolation, validation, reset and account export. The browser QA fixture supports profile-default saves and multiple synthetic sources; its generated video bytes do not prove live-provider compatibility.

## Back

The browser's Back and the arrows on screen follow one rule, in `apps/frontend/src/lib/back.ts`: Back undoes the last thing that opened, once.

- **What is a step.** Another page, an episode's sources, the player, and the pages over a channel being made. A season, a tab, a filter typed into Discover, another source, the next episode and another channel replace the step they are on.
- **Arrows** call `leave(router, address)`. If that address is what the page was opened over, it goes back there, past anything opened on the page since. Otherwise it takes the page's place, so a link opened from outside leads to the title's list or Home and never out of Wadi. The same happens when the browser has dropped that page from a long visit. To know which, every history entry carries the places behind it (`trail`). It survives a reload.
- **After another episode** in the player, the sources and the season underneath move to that episode before they are shown (`beforeLoad` of the title's route).
- **Sheets, panels, dialogs and menus** have no entries of their own. When one is open, Back steps forward again and closes it the way Escape does. This needs a step behind it: on the very first page of a visit there is none, and Back leaves as the browser sees fit.
- New layers over a page go in `layers` in that file. A new kind of panel only has to be a Radix one.
