# User testing checklist

The desktop development build and sign-in window were opened, and the web login page responds. Authenticated flows, playback, automated tests and installers remain for user testing. Use a disposable Postgres database and ordinary test media first.

## Hosted API and data

- Apply the schema and create the first account (no invite needed, becomes the admin), then login/logout and reconnect desktop through the browser.
- As the admin, make an invite and join with it from a private window. Check that a second person is refused once it is used up, that a wrong email is refused on an invite for certain people, and that turning a link off stops someone who has not entered their email code yet. A member must not see **Invite someone**.
- With 1Password, iCloud Keychain, Chrome and Bitwarden in turn: sign up from an invite and check that saving is offered once the emailed code is accepted, with the right email and password. Log out and fill it again, reset the password and change it in Settings, and check that the same saved login is updated rather than a second one made. Saving must not be offered for an invite code, an addon link, an API key name or a profile name. Open `/.well-known/change-password`: it leads to the password setting. No automated check covers what a password manager offers.
- Choose **Forgot?** on the login page. Check that the emailed code sets a new password and signs in, that other browsers, the desktop app and connected apps are signed out, and that the "password was changed" email arrives. An email without an account must get the same page and no email.
- Import a copy of the old SQLite database into an empty Postgres database. Check profiles, addons, lists, settings and resume positions.
- Confirm different users/profiles cannot access one another's data. Delete/select profiles and reorder addons.
- Try expired, replayed and incorrect-verifier desktop sign-in codes. Only a fresh matching code should establish a session.
- Inspect the packaged desktop files: no DATABASE_URL, server auth code, SQLite database or plaintext session token.
- Quit/relaunch with the OS keyring locked/unlocked. Confirm logout invalidates the hosted session.
- Stop the API temporarily and confirm a retry works after it returns.

## Desktop media

- Try H.264/AAC, H.264/DTS or AC-3, and a source needing video conversion.
- Confirm initial playback starts before the source finishes downloading. Observe audio-only conversion copying video.
- Seek well ahead and back, change audio tracks, change playback rate, pause for several minutes, then resume.
- While an unbuffered seek is loading, wait past the controls' auto-hide delay. Confirm Back, episode selection, the timeline and toolbar remain visible over the held frame, with no full-screen loader, at desktop and phone widths.
- During that loading state, pause/resume, seek again, mute, and use playback keyboard shortcuts. Confirm the latest seek wins and a pause remains paused when the new buffer is ready. Initial loading without duration should keep seeking disabled.
- Check A/V synchronization, duration, saved position and subtitles after each change.
- Try rapid seeks/back navigation while the first session is preparing. Confirm no orphan FFmpeg processes remain after closing the app.
- Try a source requiring provider headers. Verify no app bearer token reaches the provider.
- Check cache growth and a high-bitrate source; confirm bounded storage and useful failure messaging.
- Try software fallback on a machine without supported hardware encoding.
- Check keyboard navigation and fullscreen.
- Turn the network off for ten seconds and for a minute while playing. Confirm the first is hidden or shows Reconnecting, and the second returns to the same position.
- Let the computer sleep during playback and while paused, then resume.
- Try a file with embedded text subtitles, one with picture subtitles, and an HDR file with conversion on and off.
- Open Audio & subtitles with a file that has several tracks. Pick a commentary track and subtitles in a second language, then change source and episode. Confirm the language and kind are kept, and a sync change is not. Then pick a language under **From another source** on each tab, and confirm the video carries on from the same place with it.
- Try an older subtitle file that isn't UTF-8 and an ASS file from an addon.

## Web and external playback

- Play an MKV with Japanese sound, a signs-only track and full English subtitles. The full ones come on by themselves, stay in time after jumps, a change of sound and at 1.5×, and **Audio & subtitles** lists them under In this file.
- Try direct browser-compatible media and a provider without CORS. The latter plays when the browser can open the file itself, and otherwise moves to another source or offers desktop/external/copy options.
- On a real iPhone and Android phone: play an MKV with Dolby sound, lock the screen and use its buttons, open picture in picture, switch between Wi-Fi and mobile data, seek near the end of a long film, and on the iPhone go fullscreen with subtitles on, including some from inside an MKV, and jump while there. Headless browsers cannot show any of these.
- In browser network tools, confirm video bytes go to the provider, never `/api/stream-proxy` or `/api/conversions`.
- Check every external-player preset on its listed platform with the app installed, plus an absent app.
- Download/open an M3U. Switch presets and confirm the custom template is preserved.
- Save custom settings, reload, and verify they are shared with desktop through Postgres.
- Use the **Copy link** button during playback; verify the exact current URL and query parameters. Change sources, copy again, and test the selectable-link fallback when clipboard access is denied.

## Appearance

- In Settings → Appearance, choose each theme and look at Home, a show, the guide, a dialog and the player. Reload in each: no other colour may appear first. Check the colour of the browser's bar on a phone, and that Match system follows the system while Wadi is open.
- Drag the size slider with a mouse, with a finger and with the arrow keys. Nothing changes until it is let go, and it stays under the pointer where the page can scroll. At 80% and 150%, open menus, reorder Home's rows, use the source panel, the guide, time slots and the player. The video and its subtitles keep their size.
- On an iPhone and an Android phone, only 100%, 110% and 125% are offered. Rotate it, pinch, and open the keyboard: the size stays.
- On desktop, use View → Zoom In, Zoom Out and Actual Size and check that the slider follows. Restart: the window opens in the chosen size and colour. Check the space around the macOS window buttons at 80% and 150%.
- Hide pictures and titles, then look at a show you have partly watched, the player's episodes, the next-episode card, New episodes, the guide and a playing channel. Tick an episode as watched and it appears at once. No title may be left in a tooltip or for a screen reader.
- Try sizes and themes in Firefox as well.

## Packaging

- Build/install Windows, macOS and Linux packages on their target architectures.
- Verify browser sign-in callbacks on each OS, native FFmpeg availability, OS keyring behavior and app shutdown.
- Configure signing/notarization and verify installed trust before publishing.
- Update from the published release to the next one on each system, once with Restart to update and once by quitting. Confirm that nothing downloads while a video plays, that Keep editing calls off the restart, and that the page, sign-in and preferences are still there. On Linux, cancel the password window once: the old version must open again, and the next try must ask again and work.
- Run `scripts/update-test/applications.sh` on a Mac after changing how the app is exchanged, or for a new macOS.

## IntroDB skip segments

- Settings → Playback → Skip intros and recaps is on for new accounts. An account that had turned it off stays off for all its profiles until a profile changes it. Changing it for one profile must not change another profile, and must follow that profile to another device.
- Disable it and confirm buttons disappear and no segment requests are made. Test loading/saving failures; they must not silently enable the feature.

- Play an IMDb-backed episode with IntroDB coverage. Check that Skip recap, Skip intro and Skip outro appear only inside their segments and seek to the reported end, preserving pause/play state. Repeat on web and desktop conversion.
- Reach the skip button with the keyboard and activate it with Enter. Check the button stays available when the ordinary auto-hide timer expires.
- Seek backwards into a segment, change episodes and switch sources. Confirm no timestamps from the previous episode appear.
- Confirm an outro ending before a post-credits scene stops at that end, without forcing the next episode. Existing next-episode autoplay settings still apply.
- Try a title without IMDb identity, an uncovered episode, an unavailable IntroDB endpoint and a stream shorter than the segment end. Playback must work without skip buttons or metadata errors.
- Check phone-width controls and a fullscreen player. External players do not receive Wadi skip controls.

## Detail pages and stream providers

- Open a film with legacy skip-selection on and off. The page and the full source list should stay visible until choosing a source, with a chip for each addon above the list. Choosing a row starts playback directly.
- Open a show you are partway through. It should open on that episode, highlighted and in view, without the page moving. Repeat with a finished episode (the next one), a new show, a link to one episode, and a show with only specials. Slow the watch history down by a few seconds: the page opens on a guess and corrects itself, but not once you have scrolled, pressed something or pointed at an episode.
- Press an episode, then Back, once with the arrow and once with the browser's or phone's own Back: the list is where it was and the episode has the focus. Press Back halfway through the slide, and repeat with reduced motion (no slide).
- Mark an episode watched and not watched with a mouse, by touch and with the keyboard.
- Try a show with 30 seasons, a season with 200 episodes, a title without artwork, and a very long name, at 320, 390, 768, 1100 and 1440 pixels in both themes. On a phone the first episodes or sources are on the first screen, and nothing hides under the bottom bar.
- Scroll down to Cast and More like this, press a person, open one of their titles and go Back. In the network panel, nothing is asked for before you get there.
- Refresh a populated list. Existing rows must remain clickable until that addon's new results arrive; on a refresh error they stay visible. A successful empty result should remove only that addon's old rows.
- Delay one addon while another responds quickly. Fast results should appear immediately, and late ones must not move the row under the pointer or the focused row; a hung addon should fail after its own ten-second timeout.
- Fail one provider (including TorBox), then all providers. Confirm named non-blocking messages, a reason where known, and a retry for each failed addon. Retry should not refetch successful addons, and working/cached streams should remain usable. Repeat in the Sources drawer and the player's episode picker.

## New episodes

- Save shows with episodes that came out today, yesterday and last week, one with several, and one with only upcoming episodes. The bell counts the shows that are new, the list groups them by day, and nothing upcoming is in it. Open and close it: the count goes, and the dots with it the next time.
- Clear one line with the mouse and one with the keyboard, then everything, and use Undo each time without the list closing. Sign in on another device: the same lines are gone there, for this profile only.
- Watch an episode and mark another watched. Both leave the list and the +1 badges.
- Close the list with Escape, Back, and a press beside it. The bell has the focus again. Press a line for several episodes: the first unwatched one opens.
- Try it at 900 pixels wide, in a window under 560 pixels high (the bell joins the links), with fifty shows, with none, with very long names, in Light, Sand and Oasis, at 80% and 150%, and on Settings and a title's page.
- Turn on **Hide spoilers**: the pictures of unwatched episodes are blurred from the start, and with titles hidden a line says only S1 E9. An episode that was begun shows both.
- Turn off **Show new episodes** in Home settings: the bell goes, also while Wadi loads, and the +1 badges stay. A profile that had hidden the old row starts like that.

## The bar on a phone

- The bar has Home, Search, the middle button, Watchlists and the profile picture. Press the middle one: Channels, New episodes and Discover spring out of it, and go back in with the X, a press beside them, Back, Escape or another button of the bar. Press again halfway through either way: they turn around without a jump.
- Press the middle button, slide to a choice and let go there, on a real iPhone and Android phone as well. Let go beside the choices: they stay. Swipe home from the bottom edge starting on the button: they go.
- With something new there is a dot on the button and a count on New episodes, and both go once the list has been open. On Channels, Discover and titles opened from them the middle button is the current one. Turn off **Show new episodes**: the other two come out, evenly.
- In the list, swipe a line left and right, clear one with its X, clear everything, and use Undo each time without the list closing. Pull the sheet down on its handle, its title and a line. With fifty shows it scrolls, and scrolling never clears a line. On an iPhone, swipe back from the left edge over a line: the line stays.
- Repeat at 320 pixels, on its side, installed on a phone with a home indicator, with larger text, in Light, Sand and Oasis, at 110% and 125% where they are offered, with reduced motion (a fade only) and with VoiceOver or TalkBack. Up to 800 pixels wide a mouse gets the same bar, and from 801 the rail and its bell are as before.

## Top of Home

- Before updating, choose For you, First catalog, one catalog, one watchlist and Nothing on different profiles. After it each shows the same as before, and the page lists that choice.
- Settings → Home → Top of Home: add a catalog and a watchlist, drag them with the mouse, by touch and with the keyboard (Space on the handle, arrows, Space), and turn them off and on. The banner on the page follows, and Home shows the same titles in the same order.
- Slow one addon down: Home shows a title of another source at once and nothing moves when the slow one answers. Break an addon: its titles are left out without a message. Uninstall one: the page says it is no longer available and can remove it.
- Reload Home: the banner is there at once with the last titles. Turn everything off: no banner. Turn off **Also keep these as rows**: those rows go from Home, and come back as they were.
- Change the top of Home in the release before this one, on another device. The new one follows.

## Profile pictures

- On a real iPhone and Android phone, edit a profile: scroll to the last picture, choose it and save, then type a name with the keyboard open. **Save** stays in reach, also in landscape.
- With VoiceOver and TalkBack, move through the pictures: each is read out by name, with the chosen one marked.
- Reload Home with a picture chosen, on a slow connection. The picture is in the navigation from the start, without the first letter showing before it.
- In a packaged desktop app, turn the network off and reopen Wadi. The pictures still show.

## Import from Stremio

- Export your own data from Stremio's settings and import it in **Settings → Addons**. Compare the addons, Saved, Continue Watching and a half-watched show with Stremio. Tests only use made-up files.

## Restore from Wadi

- Download your data in **Settings → Account**, delete a list and a profile, watch something, then restore the file. What was deleted is back, what you watched since is kept, and **Settings** starts switched off. Restore it once more: nothing changes.
- Restore the same file into a new account and compare Home, the lists, Continue Watching, the channels and the addons. Repeat on a phone.
- With a large account on the hosted version, check that the download is complete.

## Playback defaults and source switching

- Choose different resolution/language/recovery defaults for two profiles; switch between them and reopen on another device. A profile without an override uses device defaults; Fine tuning → Use this device’s defaults restores those defaults.
- Choose an episode, play a stream, and confirm manual source selection still works on returning from the player.
- Switch quality while playing and paused, including after a rewind to zero. Confirm the position and pause state survive, and the selected source is retained when reloading.
- Fail the first two sources or delay startup beyond the wait limit. Confirm bounded recovery, no repeated URLs, and manual selection after exhaustion. Disable recovery and confirm errors remain manual. Desktop seeks must not trigger startup recovery.
- Open Sources while watching, on desktop and a phone: the video keeps playing beside it. Reach all controls and close with the X and Escape. Try each suggestion under Something wrong? and confirm playback carries on from the same place.
- With autoplay enabled, inspect network requests near the end of an episode: next-episode metadata is fetched once, no second video/conversion starts, and cancellation keeps the current episode.
- For providers with bingeGroup hints, verify family continuity across episodes, season opt-out, profile isolation, and Forget what worked. Verify external players/copy-link retain manual launch.
