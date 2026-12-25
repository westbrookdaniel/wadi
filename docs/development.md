# Development and deployment

Use Node 24 and pnpm 10.34.10. Create a Postgres database and set `DATABASE_URL` in the shell for the schema command. Copy `apps/frontend/.env.example` to `apps/frontend/.env.local` for Next.js development.

```sh
pnpm install
pnpm db:migrate
pnpm dev
```

The schema command reads the shell environment, not Next.js `.env.local`. The web app runs on port 5173. Locally, run migrations yourself; production deploys run them (see below). They never run on each request. Existing routes are served by the Next.js API catch-all using an Express handler and a small Postgres connection pool.

For a local database, create a root `.env` using `.env.example`, choose a local password, and put the same connection URL in `apps/frontend/.env.local`. Then run:

```sh
docker compose up -d --wait
node --env-file=.env scripts/migrate-postgres.mjs
pnpm dev
```

Compose stores Postgres data in a persistent named volume and binds port 55432 to loopback only. `docker compose stop` keeps the data. Neither local environment file is committed.

### Import existing Wadi data

Run the schema migration first. Stop writes to the old SQLite app and back up its database. Point `DATABASE_URL` at an empty destination database, then run:

```sh
pnpm db:import /absolute/path/to/wadi.sqlite
```

The import preserves account IDs, password hashes, sessions, profiles, addons, lists, progress and settings. It uses a transaction, refuses nonempty target tables and opens SQLite read-only. Keep the SQLite backup until you have checked the imported data. Existing external-player templates are retained as Custom.

Imported accounts are always members, so [choose an admin](#invites-and-the-admin-role) afterwards.

## Deploy Next.js to Vercel

1. Import this repository and set Root Directory to `apps/frontend`. Enable access to source files outside the root directory for the pnpm workspace.
2. Use the Next.js framework preset and Node 24. The build command comes from `apps/frontend/vercel.json`, which overrides the dashboard; let Vercel manage the output directory. Only `main` is built, set in the same file: previews of other branches used up the daily deployment limit. Keep access to System Environment Variables enabled: without `VERCEL_ENV`, production deploys skip the database update. Install dependencies with the committed lockfile.
3. Set server-only `DATABASE_URL` to Railway's public Postgres connection URL. Vercel cannot reach Railway private networking. Set DATABASE_SSL_CA to the public root certificate from the database, and DATABASE_SSL_SERVERNAME to postgres.railway.internal. The server verifies that identity through the public TCP proxy. Keep these server-only, and update the CA when rotating database certificates. Never disable certificate verification.
4. Every production deploy applies [`server/schema.sql`](../apps/frontend/server/schema.sql) itself, after the build and before the new version goes live. If that fails, or a table stays busy for 5 seconds, the deploy stops and the old version keeps running; redeploy to try again. Preview builds, CI and `pnpm build` never touch the database. Do not run `vercel build --prod` on your own computer: with the production settings pulled, it can update the live database. Because the old version keeps serving until the switch, and a rollback keeps the new schema, only add to `schema.sql`: every statement must be safe to rerun and safe for the previous release.
5. Configure a verified Resend domain and server-only RESEND_API_KEY with sending access. EMAIL_FROM defaults to Wadi <noreply@watchwadi.com>. Registration and previously unverified accounts require an emailed code before a session is issued. New accounts also need an invite; see [Invites and the admin role](#invites-and-the-admin-role).
6. Set optional public installer links described below. Keep the Next.js app and database in nearby regions.

`SESSION_TTL_DAYS` defaults to 30. Each warm API instance uses a pool of at most three connections; a pooled database endpoint is advisable as concurrency grows. The app does not create cloud resources.

| Setting | Where | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Vercel server / migration shell | Postgres connection, never public |
| `SESSION_TTL_DAYS` | Vercel server | Session lifetime |
| `NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL` | Web build | Optional direct installer/release-page link |
| `NEXT_PUBLIC_DESKTOP_RELEASES_URL` | Web build | Release listing linked by `/desktop/download` |
| `WADI_WEB_ORIGIN` | Desktop build | Hosted Wadi origin, e.g. `https://watchwadi.com` |
| `WADI_VIDEO_ENCODER` | Desktop runtime | Optional `libx264`, `h264_videotoolbox`, `h264_nvenc`, `h264_qsv`, `h264_amf` |

The web player remains available. A sidebar link offers the desktop download, and failures expose external playback/copy-link options. Hosting costs exclude video transfer because it bypasses both Vercel and Railway. Railway still bills database traffic crossing to Vercel.

## Server logs

In Vercel, open the project's **Logs** and search for a request ID. Every API answer has one in `X-Request-Id`, and an answer that says something broke repeats it as `request_id`. `server/log.js` writes one JSON line for each of these:

| `event` | Meaning |
| --- | --- |
| `request failed` | Answered with a 500 or 503. `answer cut short` is the same after the answer had begun |
| `slow request` | Took over 3 seconds. At most one line a minute for a route on each server instance |
| `carried on after a fault` | The answer went out, but something that is allowed to fail did so for an unexpected reason |
| `tool failed`, `password email not sent` | A connected app's tool, and an email sent after the answer |
| `idle database connection lost`, `health check failed`, `server did not start` | The database went away, or a setting is wrong |

`route` is the pattern (`/api/lists/:id`), or `null` when it failed before one was found, such as while checking the session. `ms` is how long the request took. Addons that fail are not logged: the reason is kept with the addon (`addons.last_error`). A request that Vercel ends after 30 seconds only has Vercel's own line.

**Nothing private may be logged**: no emails, tokens, codes, request bodies, addresses or addon links. Only the fields picked in `log.js` are written, never the whole error. A Postgres `detail` holds the row, so it is left out, and messages have quoted values, links, emails and anything like a token replaced. Give a new `throw` a fixed message. Use `logFault` rather than `console`, and `.catch(ignoreExpected)` rather than an empty catch.

`/api/health` answers 200, or 503 when the database does not answer within 2 seconds. Each instance asks the database at most once every 5 seconds. The app's connections stop a statement after 15 seconds (`server/database.js`); migrations and other scripts have their own limits. PgBouncer refuses those settings unless `ignore_startup_parameters` lists `statement_timeout` and `idle_in_transaction_session_timeout`.

## Invites and the admin role

**Sign-up is invite-only.** There is no setting for it: from the first deploy of this version, a new account needs a working invite. Existing accounts, signing in, desktop sign-in and finishing the verification of an existing account do not. Someone who asked for a sign-up code before the deploy and has not finished needs an invite to start again.

Every account has a role in the `users.role` column: `member` (the default) or `admin`. Only admins can make invites.

- **New install:** the first account of an empty database needs no invite and becomes the admin once its email is verified. This never applies while any account exists, even if none of them is an admin.
- **Existing install:** nobody is an admin yet, so nobody new can join until you choose one. Do this once, after the deploy has updated the database:

  1. Deploy and wait for it to finish.
  2. In a shell, set `DATABASE_URL` to the live database, plus `DATABASE_SSL_CA` and `DATABASE_SSL_SERVERNAME` if you use them.
  3. Run `node scripts/set-role.mjs you@example.com admin` with the email of an existing, verified account.
  4. Reload Wadi. **Invite someone** is in the menu under your profile picture. Members don’t see it.

The script changes exactly one account, or nothing, and says which. If the connection drops while it is saving, it asks you to run it again, which is safe. Run it with `member` to take the role away; that person's links stop working on the next request. No API route, import, API key or connected app can change a role.

An invite is for anyone with the link, or for a list of exact emails and whole domains (`@example.org`, without subdomains). It has a limit on how many can join and a date it stops. Both are checked when the email code is requested and again in the transaction that makes the account, which locks the invite, so simultaneous sign-ups cannot pass the limit. Turning an invite off deletes it. Removing an account deletes its invites and leaves the people who joined.

Unknown, used-up, ended and turned-off codes all get the same answer. Checks are limited to 60 per network in 15 minutes. Codes are sent in request bodies rather than API addresses, but the page address `/invite/<code>` can still appear in your host's own access logs. Links use `WADI_PUBLIC_ORIGIN`, which defaults to `https://watchwadi.com`.

Rolling back to a version without invites opens sign-up again.

For another admin-only route, put it under `/api/admin`: `requireAdmin` in `server/admin.js` guards everything there, reads the role from the database on each request, and API keys and connected apps are refused. `role` in `/api/auth/me` only decides what the interface shows. API tests that sign up use `testInvite` from `server/test-database.js`.

## Desktop development and packaging

The desktop package compiles the shared interface with Vite; it does not package Next.js API routes. The installed app does not need Node or FFmpeg installed separately.

```sh
# Start the web API separately for local development.
WADI_WEB_ORIGIN=http://localhost:5173 pnpm desktop:dev

# Build installers against your deployed API.
WADI_WEB_ORIGIN=https://watchwadi.com pnpm desktop:package
```

On Windows PowerShell set `$env:WADI_WEB_ORIGIN` before invoking pnpm. Build on each target OS/architecture so Electron and FFmpeg binaries match. Outputs are under `apps/desktop/release`: macOS DMG/ZIP, Windows NSIS installer, Linux AppImage/DEB. React assets and binaries are generated during packaging; they are not committed.

Manual workflow runs upload installer artifacts. Set the optional `release_tag` input to the matching desktop version (for example `v0.1.6`) to build all platforms and fill a draft release before publishing. Matching version tag pushes also build all platforms and create a draft GitHub release. No signing secrets are needed. macOS preparation and finished-package checks require the target architecture in both media binaries; signature verification remains a separate required gate.

Electron is pinned to one exact version, currently 45.8.2. Electron fixes only its three newest majors, so a release stops when npm shows that the pinned one is older than that; if npm cannot be reached it only warns. The installed app needs macOS 13, Windows 10 or a Linux release that is still supported, all 64-bit. Read Electron's breaking changes before moving to another major. Electron 46 removes the `safeStorage` calls that `main.mjs` uses, so moving there means changing how the session is stored.

FFmpeg and ffprobe come from two suppliers. Macs use the Jellyfin project's [8.1.3 build](https://github.com/jellyfin/jellyfin-ffmpeg/releases/tag/v8.1.3-2). Its Windows and Linux builds contain FDK AAC, which FFmpeg says may not be shared together with GPL code, so those systems use the GPL build of the same FFmpeg series from [FFmpeg-Builds](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-11-30-12-45). It is the variant with shared libraries, because ffmpeg and ffprobe would otherwise each carry a full copy: on Windows the libraries sit beside the programs, and on Linux in `media-bin/lib`, where the programs in `media-bin/bin` look for them. The Linux build needs glibc 2.28 or newer.

`apps/desktop/scripts/media-binaries.mjs` holds each download, its version, its source and its SHA-256, which is checked every time before it is unpacked. Packages include the GPL licence and notes naming all of these. To update, change them there together and run the desktop tests on all three systems. Take a build from the last day of a month: FFmpeg-Builds keeps those for two years and deletes the others after two weeks. Do not go back to one from before November 2026, because those include zvbi, parts of which are GPL version 2 only and do not fit a version 3 build. The Mac build still has zvbi, which Wadi does not use, so look for a Jellyfin build without it when updating.

The GPL asks for the matching source for as long as an installer is offered, so keep a copy of the archives and their source. If they go in a release of this repository, mark it as a pre-release and give it a tag that does not start with `v`: installed apps read the latest release to find updates, and `v` tags start a release build.

Only one copy of Wadi runs for each user-data folder, because a starting copy clears the media cache. `single-instance.mjs` takes the lock before anything reads or writes user data. Launching again shows the open window, and makes it fullscreen if the launch had `--fullscreen`. Launching while Wadi is quitting opens it again once it has gone.

Updates use GitHub Releases; see Desktop updates below. Desktop cannot run the shared account API offline; temporary connection failures should be retried without discarding the stored desktop session.

## Local media behavior

`apps/desktop/src/media.mjs` runs one playback session at a time. `plan.mjs` decides how to play a file and builds the FFmpeg arguments, and `source.mjs` reads the provider link. A session probes the source and produces a short HLS buffer while continuing to fetch/convert the movie:

- A compatible MP4, or a VP9/AV1 WebM, with one audio track and no text subtitles plays through a local byte proxy without conversion.
- H.264 video and AAC audio in other containers are copied into HLS. So is HEVC, including 10-bit and HDR, when the renderer reports that this computer decodes it. Chromium can only start H.264 at an IDR frame, so a segment that begins with any other keyframe (open GOP) switches that source to conversion.
- Compatible video is copied while unsupported audio is converted to AAC, in 5.1 when the audio output has six channels and stereo otherwise.
- Unsupported video is converted to H.264. macOS first tries VideoToolbox; other platforms default to software unless an encoder is selected. Converted video is at most 1080p, and HDR is tone mapped. Failed hardware encoding continues in software.
- A source that probes as compatible but cannot be copied (H.264 in an AVI, for example), or that fails in the player, is converted once at the same position without asking.
- Copied video can only start at a keyframe, so a session reports the real `offset` it begins at and the `position` to show first. Everything drawn over the video uses those original times. FFmpeg versions disagree about how `-copyts` and `-ss` combine, and a system FFmpeg can be used on Linux, so `plan.mjs` uses `-copyts` only after an input seek. Check picture, sound and subtitle times on all three when changing it.
- Text subtitles inside the file are written beside the video as WebVTT files that grow while it plays. Picture subtitles are listed but cannot be shown.
- The initial audio track follows the viewer's saved language, then the file's default. Commentary comes last. Tracks may also say their `channels`, `kind` (commentary or description) and `hearing` (subtitles for the hard of hearing), which the app treats as optional.
- Pausing retains the current frame and conversion session. Conversion waits once the short look-ahead buffer is full.
- Buffered seeks and playback-speed changes reuse the session. Seeking outside the buffer or switching audio tracks starts a new one; seeking depends on provider support.
- Audio and video conversion defaults to On in device settings. Turning it Off prevents encoding; compatible playback and remuxing remain available. The full movie is never required before playback starts.

Only one conversion runs at a time. The rolling playlist retains roughly 96 seconds plus a deletion margin, and the look-ahead shrinks once 384 MiB is waiting, so high-bitrate sources use bounded storage without stopping. Closing playback terminates its subprocess, and stale sessions are removed. Source credentials are not logged or sent to the hosted media API.

FFmpeg and ffprobe read files through this service instead of from the provider. That is where interruptions are handled: a dropped or stalled connection resumes at the same byte for about fifteen seconds, which the look-ahead usually hides, and one that never comes back is reported instead of looking like the end of the film. HLS and DASH addresses are the exception; FFmpeg opens those itself. Failure messages are fixed sentences, so a provider link never reaches a log or the interface.

FFmpeg 8 needs help in three places. It refuses playlist segments whose names end in anything but a media extension, so `media.mjs` turns that off where the option exists. The protocol whitelist still limits a playlist to HTTP and HTTPS addresses, so it cannot open a file on this computer. It believes a file that names only some of its colours, and it forgets the HDR brightness before tone mapping, so a conversion first reads both from the first frame when the file does not give them.

A `progress` or `status` answer is `{ error, retry?, reconnecting? }`. `retry` means the session was lost but the source may be fine, so the player starts a new one at the same position, at most twice in a minute. A session ends after five missed heartbeats, counted in timer ticks so that sleep does not end it.

This revision does not promise real-time 4K conversion on every computer, picture subtitle rendering, torrent downloading or local conversion served to other devices. The shared external subtitle overlay remains available. Local media URLs are authenticated, loopback-only and scoped to this app.

## External players

Settings → App and player → Play videos in offers Wadi, copying the link, or an external player. Players include Android's chooser, VLC, MPV, IINA, MX Player, Just Player, Outplayer, Moonplayer, CineUltra, Infuse, VidHub and M3U playlists, plus a custom template containing `{url}`. Each shows its platform support. Selecting another player preserves the custom template for later.

The list and link shapes follow [Stremio Web's presets](https://github.com/Stremio/stremio-web/blob/development/src/common/CONSTANTS.js) and [Stremio Core's deep links](https://github.com/Stremio/stremio-core/blob/development/src/deep_links/mod.rs). Wadi does not send external-player callbacks to Stremio. External players must be installed, custom protocol handlers may require setup, and external playback does not sync progress back automatically. M3U is the fallback when no app protocol handler exists.

## Checks for the user

```sh
pnpm build
pnpm lint
pnpm --filter frontend test
# A disposable database; tests create and remove isolated schemas.
TEST_DATABASE_URL=postgresql://... pnpm --filter frontend test:api
```

Targeted frontend, API and synthetic FFmpeg checks have been run during development. Provider compatibility and signed installer upgrades still need manual verification; see [the checklist](manual-testing.md).

### The web player

`player/use-video-player.ts` holds what a viewer notices: position, pause, recovery, offline, the end of a film, sound language. Desktop and web both use it, each with its own engine behind one `<video>` element. `use-desktop-player.ts` talks to the local service. `use-web-player.ts` works in the browser alone, and the video goes straight from the provider to the viewer. It tries these in order:

1. **The browser's own player.** It gets the link when it can play the container and every track, and the file has at most one sound track and no text subtitles that can be read here. HLS goes to Safari's own player, or to hls.js elsewhere. A provider that keeps web pages from reading the file (no CORS) always ends up here, because an element needs no permission. Nothing can be inspected then, so the element is the one to say whether it plays.
2. **Repackaging.** `web-source.ts` reads the file by byte ranges with mediabunny, and `web-remux.ts` copies it as MP4 into MediaSource, or ManagedMediaSource on iPhone. The picture is never converted. Sound the browser can't take is converted to AAC, or to Opus where there is no AAC encoder. Picture and sound have separate buffers, so changing the sound track leaves the picture alone.

The decoders for Dolby Digital (Plus) and DTS load only for files that need them, about 305 KB and 431 KB compressed. They are FFmpeg builds under the LGPL, wrapped in MPL-2.0 packages. Nothing decodes Dolby TrueHD: Wadi takes another track in the same language when there is one, and otherwise the source fails. Picture formats depend on the browser and the computer.

About 30 seconds are kept ready, and at most two connections to a source are open. A repackaged seek waits for the whole group of pictures it lands in, because the muxer writes one at a time. iPhones before iOS 17.1 have no MediaSource and only play what their own player opens.

Mediabunny does not read subtitles, so `web-subtitles.ts` does, for Matroska and WebM. `web-source.ts` hands it every piece of the file on its way to mediabunny, and it picks out the subtitle blocks. Nothing is fetched for them, with one exception: a line that began before the place someone jumped to lies in a part that isn't loaded. When the file's index lists it, up to three requests of 4 KB each get it, once the picture is there and through the same count of two connections. Another jump ends them. It reads SRT, ASS/SSA and WebVTT, plain, zlib or header-stripped. Tracks look the same as those of the desktop service, except that `watch` hands over the lines instead of a link. Lines are kept for the whole file, so going back or changing the track needs nothing new, and also when the connection is opened again. They are decoded only for the track that is on, 4 ms at a time. All tracks together hold at most 32 MB, counted after unpacking, and the longest gives up its oldest lines first. A jump can land inside a cluster, whose lines have no time until its beginning is read, so up to 512 KB of each such place is kept for that.

A browser that plays an MKV by itself keeps its subtitles to itself, so such a file is repackaged when it has any that can be read, as on desktop. If the browser can't be fed its picture or sound that way, or that keeps going wrong for another reason than the connection, it plays the file itself without them. Subtitles inside an MP4 are not read on the web. A provider that keeps web pages from reading the file leaves nothing to read.

`scripts/player-smoke/web-formats.mjs` checks all this in real browsers; see [its README](../scripts/player-smoke/README.md).

### Playback controls and shortcuts

Desktop playback keeps the video element and local conversion session alive when paused. Conversion buffers about 32 seconds ahead of the playhead, then waits. Buffered seeks and speed changes reuse that session; seeking outside the buffer or switching audio tracks starts a new one. Local output uses FFmpeg's [HTTP upload support](https://www.ffmpeg.org/ffmpeg-formats.html#hls-2) with a private loopback endpoint to apply backpressure on all desktop platforms. Look-ahead is also limited by size, as described under Local media behavior.

Press `?` for the shortcut list. `F` toggles fullscreen, `/` or `Cmd/Ctrl+K` opens search, `H` opens Home, and `Cmd/Ctrl+,` opens Settings. While watching, use `Space` or `K` to play/pause, left/right arrows to seek five seconds, `J`/`L` to seek ten seconds, up/down arrows for volume, `M` to mute, and comma/period to change speed. Shortcuts leave text fields and open dialogs alone.

The synthetic local-conversion checks run with `pnpm --filter @wadi/desktop test` after desktop assets are prepared. They use the bundled FFmpeg binaries. `playback.test.mjs` plays whole sessions against `test-support/provider.mjs`, a loopback host that can drop, stall, expire, ignore byte ranges or answer with a web page. Provider playback and packaged installers still need manual testing.

### Desktop updates

Wadi updates itself with [electron-updater](https://www.electron.build/auto-update), pinned to one exact version. It checks ten seconds after it opens, every six hours, and from Check for updates. It downloads quietly, never while something plays, and then shows one button, Restart to update. An ordinary quit installs it too, and leaves Wadi closed. After a restart, Wadi opens on the page where it was.

`updates.mjs` decides when, `installers.mjs` how this copy can be replaced, and `release-files.mjs` names the files of a release:

| Copy | How it is replaced | On an ordinary quit |
| --- | --- | --- |
| macOS | `mac-bundle.mjs` unpacks the ZIP, checks it and exchanges the two apps in one system call (`renamex_np`) | Yes |
| Windows, for one person | The new installer runs silently | Yes |
| Windows, for everyone | The same, after the administrator prompt | No, only from the button |
| AppImage | The new file takes the place of the old one in one step, under the name it has | Yes |
| .deb | `apt-get`, after the system's password window | No, only from the button |

A copy that cannot be replaced shows Download update, which opens its installer in the browser: one that runs from a disk image or a folder that this person may not change, a .deb without `pkexec` or that another package manager installed, or one where the same version has failed twice.

An update must be newer, come over HTTPS from `WADI_RELEASE_REPOSITORY`, and match the size and SHA-512 that the release names for the one file this copy needs. Other files in the list are ignored, so a later release may add some; the names in `release-files.mjs` may never change. On a Mac it must also have an intact seal, the same bundle identifier, the expected version and architecture, a macOS that is not too old, and no path or link that leaves the app. The installers have no paid signature, so all this trusts whoever may publish a release in that repository. Squirrel, Electron's own updater for macOS, refuses apps with ad-hoc signatures, which is why Wadi exchanges the app itself.

Just before installing, Wadi checks the downloaded installer's hash again, and that it has not itself been moved or replaced since it opened. A release that is withdrawn after it was downloaded is dropped at the next check.

If Wadi stops during an update, the old app stays, whole. The one exception is a Windows installer that is stopped while it copies files; running it again repairs that. When an update for a quit finds Wadi open again, it waits for the next quit. If someone declines the administrator prompt on Windows, the old Wadi stays but does not open again by itself. Nothing goes back to the old version when a new one installs but cannot start, so try every draft.

`scripts/update-test/run.mjs` builds two versions under another name, installs the first and lets it update to the second from a feed on this computer. The feed belongs to the test's own entry: Wadi itself knows only GitHub's. `desktop-update-test.yml` runs it on all three systems when something that takes part in an update changes. On a Mac, add `--hidden` to keep its window away. `scripts/update-test/applications.sh` does the same in the real Applications folder; run it yourself, because macOS may ask something.

macOS releases use explicit ad-hoc signing (`identity: "-"`) without Apple certificates or notarization. Hardened runtime is disabled because ad-hoc signatures have no Team ID for library validation. CI verifies the finished app and bundled media binaries before uploading installers. Users must approve the first launch in System Settings → Privacy & Security → Open Anyway; updates that Wadi installs do not ask again. Windows and Linux installers remain unsigned.

#### Publishing a release

1. Raise `version` in `apps/desktop/package.json` and merge it. Installed copies only move to a higher version.
2. Push the matching tag, such as `v0.4.0`, or run the Build desktop release workflow with `release_tag`. It fills a draft, which nobody is offered. `check-release.mjs` refuses it unless it has exactly these files and the three lists match them:
   - `Wadi-<version>-mac-arm64.dmg`, `.zip` and `.zip.blockmap`
   - `Wadi-<version>-win-x64.exe` and `.exe.blockmap`
   - `Wadi-<version>-linux-amd64.deb` and `Wadi-linux-x64.AppImage`
   - `latest-mac.yml`, `latest.yml` and `latest-linux.yml`, which installed copies read
   - `SHA256SUMS`, which covers all of the above
3. Download the draft's installers and try them. Never replace, rename or remove a file by hand: the lists hold their hashes. Run the workflow again instead.
4. Publish the draft as the latest release, not as a pre-release. Installed copies find it within six hours.

If a published release is bad, delete it or mark it as a pre-release. Copies that have not updated yet are then offered the one before it, which is not newer, so they stay. Copies that have updated do not go back: publish a fixed release with a higher version. Never publish different files under a version that has been published.

## iOS home-screen app

Open watchwadi.com in Safari, choose Share, then Add to Home Screen. The manifest and Apple touch icon launch Wadi in standalone mode with safe-area spacing. The app requires a network connection; account data and video are not cached for offline use.

### IntroDB timestamps

IntroDB is on by default. Settings → Playback → Skip intros and recaps stores the active profile’s choice in `user_settings.skip_segments_enabled`. While that is NULL the account’s earlier choice in `users.introdb_enabled` applies. Production deploys apply the schema update. `/api/settings/introdb` reads/writes only the authenticated user’s active profile; the segment endpoint checks this preference before reading its cache or calling IntroDB. Account export includes the preference.

When enabled, the built-in player requests `/api/skip-segments` through the normal authenticated API client. The server calls `https://api.introdb.app/segments` with an IMDb ID and season/episode, or `is_movie=true`. Only title identifiers are forwarded: no account credentials or stream URLs. A server route is required because IntroDB's CORS response does not allow the Wadi web origin.

Successful lookups and missing entries are cached for one hour in a bounded process-local cache; upstream failures are cached for one minute. Requests time out after five seconds and identical in-flight lookups are shared. The optional metadata never blocks playback. Timestamps are seconds, validated before use, and hidden when they exceed the current stream duration. Unknown addon IDs are not guessed or resolved via extra services.

Skip buttons use the existing player seek handler (including desktop conversion), preserving pause state and progress handling. Skipping is manual; the outro button seeks to the segment end rather than forcing the next episode. The hosted API must be deployed alongside this frontend feature for desktop lookups to work.

Run `node --test apps/frontend/server/introdb.test.js` for the isolated proxy checks and the frontend test suite for segment identity, boundaries and player controls.

## API keys and MCP

See [integrations.md](integrations.md) for the REST contract, OAuth setup, scopes, database migration and testing. Production deploys apply the additive integration schema. Set `WADI_PUBLIC_ORIGIN` for non-production domains.

## Playback defaults, progress and password admission

New subtitle settings start at **1.15×** (15% larger); existing saved scales are retained. Outline weight defaults to the legacy **1.5px**, ranges from 0–6px, and shares its rendering function with the live preview. Settings → Subtitles saves the style to the active profile (`user_settings.subtitle_style_json`); a profile that never saved one uses the style this device had before. A title override stores only what was changed there, except that the outline and background are stored together, including legacy 1.5px borders; **Use my defaults** in the player clears the override and the explicit subtitle-track choice, and **Use my default style** clears only the look and position. Automatic track selection does not create an override. Local title edits save immediately so closing the player cannot discard a pending debounce.

Local playback checkpoints store position and freshness (plus the local action timestamp used to reconcile acknowledgements). Numeric legacy checkpoints are fallback-only when there is no dated server progress. Both decoders wait for a fresh watch-data request on mount, compare timestamps rather than maximum position, and permit a local fallback after a failed fetch. Writes for one profile/title/episode are serialized; late acknowledgements cannot overwrite a later local rewind. A finished fetch does not interrupt an already-running decoder. Back during initial loading cannot save a zero checkpoint. This uses client clocks for unsynced checkpoints; devices with incorrect clocks can still fall back to server progress (checkpoints over one minute in the future are not preferred).

Signing in and up share Postgres-backed limits, checked **before Argon2** (`server/auth-throttle.js`). A network is an IPv4 address or an IPv6 /64.

| Limit | Tries | Window |
| --- | --- | --- |
| One email from one network | 10 | 15 minutes |
| One network, all emails | 60 | 15 minutes |
| One email from all networks together | 100 | 1 hour |

The last one slows guessing from many networks. Strangers can fill it, but need ten networks, and it does not apply to a network where that account signed in, or renewed its session (`/api/auth/me`, about every 15 days), in the past 30 days. Someone on a new network is then shut out for up to an hour, and can still use **Forgot?**. Known networks also have their own capacity, so filling the table does not shut them out. The other two limits always apply, so someone sharing the owner's network can still use up its ten tries.

Both keep a `network:` row with a hash of the email and network together, for 30 days. No address is stored. An unknown email is checked against a fixed Argon2 hash, so that it takes as long as a wrong password.

Every try counts, right or wrong. Blocked requests return 429 with `Retry-After` and do not extend the window. Rows are in `integration_rate_limits` with a prefix for each use (`auth:`, `known:`, `invite:`, `verify:`, `reset:`, `import:`). Each prefix has a capacity, 50,000 for `auth:` and 10,000 for the others, and refuses new rows for a minute when full. A short transaction with an advisory lock coordinates instances.

Codes for a new or unverified email are limited the way password resets are (`codeLimits`): one a minute and 5 an hour for an email from one network, 10 an hour from one network, and 15 an hour for an email from anywhere. `email_verifications` holds one code per email, so someone with a working invite can still replace another person's sign-up code by asking for the same email. Sending again fixes it.

On Vercel, the limiter uses a valid `x-vercel-forwarded-for` address; elsewhere it uses the socket peer and ignores untrusted forwarded headers. This follows the existing ingress assumption and [Vercel's request-header contract](https://vercel.com/docs/headers/request-headers). A custom reverse proxy may group clients under its own IP until its trust boundary is explicitly configured; no hosting WAF is assumed. NATs share the IP budget. The limiter reduces application hash work, not all possible database/network denial of service.

## Password reset and change

`server/password.js` holds both. **Forgot?** on the login page emails an 8-digit code that lasts 15 minutes and allows five tries. The answer is always the same: the limits, the saved row and the wording do not depend on whether the account exists, and the email is sent after the answer (`waitUntil` on Vercel), so its time and any failure only reach the logs.

A code belongs to the page that asked (its `challenge`). Sending again from that page replaces it. A request from anywhere else makes its own code, so a stranger can neither cancel nor use up the owner's. Limits use the shared limiter with `reset:` keys and their own 10,000 capacity, so reset traffic never counts against signing in. Requests per hour: 5 per email from one network, 15 per email overall (not counted for a network that signed in to it lately) and 20 per network, one a minute for the same email and network. Attempts per 15 minutes: 15 per email from one network and 30 per network.

Resetting or changing a password ends every other session (web and desktop), unused desktop sign-in codes, all API keys and OAuth connections with their tokens, unfinished email verification and other reset codes. A change keeps the session that made it. Anything that grants access locks the account row first and checks again, so nothing asked for with the old password can finish after the change.

## Appearance: themes, size and spoilers

Settings → Appearance is kept per device, in `wadi.device`.

- **Themes.** The colours are the token blocks at the top of `src/index.css`; `themes` in `src/lib/look.ts` repeats each background for the browser's bar and the desktop window, and `look.test.ts` checks that the two agree and that text meets AA. Use the tokens (`text-primary-text` for accent-coloured text) rather than a colour of your own. The player and the log-in pages are always `dark`. Light and Dark take a little colour from the pictures on Home and the other browsing pages; the rest bring their own in `--page-glow`.
- **Size.** The desktop window uses its own zoom. The web uses CSS zoom on the root, which leaves media queries and units such as `vh` alone, so `applySize` rewrites both in the loaded styles. Nothing extra is needed in new CSS or Tailwind classes. In JavaScript, `getBoundingClientRect` and pointer positions are in enlarged pixels: divide by `pageZoom()` before using them as a style, and ask media queries through `useMediaQuery`. Subtitles and the video undo it. Phones are offered 100% and up, as far as 300 CSS pixels remain.
- **No flash.** `themeScript` runs in the head and `sizeScript` first in the body, before the first paint. Desktop gets the first as `look.js`, because its content security policy allows no inline scripts.
- **Spoilers.** `useSpoilers` in `src/features/media/spoilers.ts` decides what is hidden: pass `hidesPicture(seen)` to `Artwork` as `spoiler`, and show the episode that `safe(episode, seen)` returns. An episode counts as seen once it is watched or begun, and as unseen while that is not known. Channels use `useSafeProgramme`; the server marks their episodes with `seen`.

## Signing-in forms and password managers

`src/features/auth` holds every page before the app. Each flow (`log-in`, `sign-up`, `reset-password`) is one real `<form method="post">` from start to finish. The email (`username`) and password stay in it, hidden from people and screen readers, while the emailed code is asked for: sending the code is what makes the account, so that is when a password manager has to see them. The form leaves the page only once it has worked. Passwords are held in component state alone, never in a mutation, storage or an address. Fields that are not a login use `notALogin` from `src/lib/passwords.ts`.

`/.well-known/change-password` redirects to Settings → Account. Any other unknown address under `/.well-known/` must stay a 404, or browsers ignore that redirect.

## Clean-environment verification

Use **Node 24**, **pnpm 10.34.10** (check `pnpm --version`, since some environments provide a different fallback), and a disposable **Postgres 17+** database owned by a user allowed to create/drop schemas. Tests need no email provider or production credentials:

```sh
pnpm install --frozen-lockfile
pnpm --filter frontend lint
pnpm --filter frontend exec tsc --noEmit
pnpm --filter frontend test --maxWorkers=2
TEST_DATABASE_URL=postgresql://test-user:test-password@127.0.0.1:5432/wadi_test pnpm --filter frontend test:api
pnpm --filter frontend build
```

Each API test creates and drops an isolated schema. Never point `TEST_DATABASE_URL` at production. Limit Vitest workers in constrained environments; the full parallel default can exhaust memory.

Full install/desktop packaging needs access to Electron and FFmpeg binary downloads in addition to the npm registry. If those downloads are blocked, `pnpm install --frozen-lockfile --ignore-scripts` supports frontend lint/types/unit/API/build verification, but **does not** prepare an Electron package. Desktop service tests additionally require `apps/desktop/assets/ffmpeg` and `ffprobe`: normally run `pnpm --filter @wadi/desktop prepare:assets` first. For cloud-only service tests, ignored local symlinks to installed system FFmpeg/FFprobe can be used; report that substitution and do not claim packaged-binary coverage. The Linux CI job verifies the actual package and bundled binaries.

For browser QA on a separate machine, build the frontend in the cloud, commit all source changes, then run `node scripts/browser-qa/build-bundle.mjs /tmp/wadi-browser-qa-<revision>`. Package that directory and transfer it through the approved file channel. The bundle records the exact commit and checksums, includes only tracked source/public frontend files/generated media, and runs with Node alone. Follow its README for desktop/mobile, persistence, rewind and interrupted-start assertions. Its synthetic backend is not auth-security or live-provider acceptance. No browser, build, database, secret or provider access is needed on the streaming box beyond serving those static test bytes.

## Import from Stremio

**Settings → Addons → Import from** reads the file from Stremio's *Export user data* (`stremioExport.json`). The format is undocumented and the file is untrusted, so `src/features/settings/import/stremio-export.ts` keeps only what it recognises.

The file never leaves the browser. Only the chosen addons, titles and places are sent, in parts of at most 500, to `/api/import/addons`, `/library` and `/history`. The Stremio email, tokens and everything else in it are neither sent nor stored. Importing the same file again changes nothing, and an import that was stopped can be run again.

| | Comes over | Stays behind |
| --- | --- | --- |
| Addons (whole account) | New ones that answer, after the addons already there, through the same checks as a pasted link | Local ones (`localhost`, home network), Stremio's retired `*.strem.io/stremio/v1` addon |
| Library (chosen profile) | Films and series, into Saved, with their dates | Titles removed in Stremio, and types or ids that no addon has details for |
| Watch history (chosen profile) | Watched films and episodes, and places to continue | How many times something was watched, notification settings |

- Something newer in Wadi is never overwritten, and nothing is marked unwatched. A place that is in Continue Watching stays in it, and one removed since stays out.
- Stremio keeps one date per title. Its watched episodes share that date, a second apart, so they stay in order.
- The 20 latest places appear in Continue Watching. The others are stored as dismissed on their own date, which is how For you knows that nobody turned them down. They still resume from the title's page.
- Stremio packs watched episodes into bits that only make sense beside the show's episode list. The list comes from the installed details addon and is kept in `episode_catalogs`. Without one, only the current episode and the last seen one come over, and the result says "N of M".
- Limits: a 64 MB file, 100 addons and 10,000 titles from it, the latest 5,000 seen episodes of a show, 200 addons and 2,000 import requests an hour per account.

## Restore from Wadi

**Settings → Account → Download your data** saves everything of an account as `wadi-account.json` (`/api/account/export`, `version: 1`). **Restore** beside it, or **Settings → Addons → Import from → Wadi**, puts such a file back, into the same account or another one. It shares its dialog, progress and retries with the Stremio import (`src/features/settings/import/transfer.tsx`).

`wadi-export.ts` reads the file in the browser, `send-restore.ts` sends it in parts of at most 500 to `/api/restore/*` (`server/restore.js`), and addons go to `/api/import/addons`. The server checks everything again. A file can come from anyone, so an id in it is only used to find something this profile already owns. Anything new gets a new id.

| | Comes back | Rules |
| --- | --- | --- |
| Profiles | Name, picture and colour | Matched by id, then by name. Others are made while there is room (5). The `Main` of a new account becomes the first one while it is unused and has never been edited |
| Lists | Lists and their titles, with their dates | Matched by id, then by name, and never two as one: a second `Films` becomes `Films 2`. Titles are only added |
| Watch history | Watched, places to continue, what was put away or turned down, and what was cleared from New episodes | Whatever changed last wins, cleared places included. New episodes counts from the later time its list was opened |
| Channels | Your own and kept ones, and where "In order" had got to | Matched by id, ready-made key, then name. A taken number becomes the next free one |
| Addons | Link and setup | Those already here stay as they are. New ones have to answer. After **Try again** the settings are sent once more, because Home and the source rules name addons |
| Settings | Home, playback, source rules, subtitles, skipping | Replaced, so the switch starts off when the account has settings |

- Email, password, sessions, connected apps, API keys, invites and the admin role are never read from the file. Settings that belong to a device (theme, size, spoilers, player, conversion) are not in it.
- Restoring twice changes nothing, and a restore that was stopped can be run again. Titles taken off a list since the download do come back, and episodes brought back with Undo are cleared again.
- Without **Profiles**, only profiles that are already here are filled in.
- Dates later than `exported_at` count as that moment. A part of Home that is not known here is left out, without the rest of it. The top of Home keeps its sources that are here, in order; when none that was on is, it shows Made for you.
- Requests for one profile wait for each other, so two restores at once end as one would.
- A file with another `version` is refused. Tables that are not known are ignored, and older files may lack some, so adding to the export needs no new version.
- The export is sent in pieces, and leaves out the episode lists inside saved shows. `channel_places` holds where channels that play in order have got to. The rest of a timetable is made again.
- Limits: a 64 MB file, 30 channels in a profile, 200 addons, and the 2,000 requests an hour shared with the Stremio import.

## Stream addon refresh and failures

Detail pages, the player source chooser and episode selection use independent React Query cache entries per content type, video ID and addon ID. `/api/streams/:type/:id?addon_id=...` filters the authenticated user's installed addons before fetching; omitting the filter retains the aggregate API for existing clients. Each upstream request has a ten-second deadline. Next-episode preparation fills the same per-addon cache without starting playback. Fast results can be selected while other addons are still loading.

Refetching retains cached rows; each successful addon response replaces its own rows, including a successful empty list. Failed requests retain that addon's cached rows and expose a named retry without hiding successful providers. Upstream HTTP status and recognized JSON debrid failure reasons are shown without configured paths, raw payloads or credentials. Unknown provider errors use a generic configuration/retry message. The API must be deployed with the frontend for scoped stream requests to take effect.

A film's sources are always shown; a show's appear over the episode list once an episode is chosen. The player's Copy link button copies the active URL.

## Profile pictures

`apps/frontend/shared/avatars.js` lists what `profiles.avatar_key` may hold: a colour (`avatar-1` to `avatar-6`), one of Wadi's own pictures (`avatar-camel`) or a link to an image. The server refuses any other name, and the picker shows the pictures in the order of that list. A client that doesn't know a name shows a colour and the first letter, and keeps the name when the profile is edited. A new account's first profile gets one of the pictures at random (`session` in `server/main.js`).

The files are `apps/frontend/public/avatars/<name>.webp`, 384 px square and at most 14 KB; the desktop app gets its own copy when it is built. Browsers keep them for a year, so give a changed picture a new name. To add one, add its file and a line in the list with its background colour, which shows until it has loaded, and a short name for screen readers. Don't remove a name that profiles may still have.

The frame drawn before the app starts (`boot-shell.tsx`) draws the profile's picture, or its colour and first letter, from the last visit. Keep it in step with `profile-avatar.tsx`.

## Profile isolation and playback session limits

Account data query keys include the authentication revision and selected profile. Changing either replaces the app query client and cancels old queries; late mutation callbacks retain the old client. Requests carry an optional `X-Wadi-Profile` header. The API checks ownership and uses that profile for data routes, while auth and profile-management routes retain the session's selected profile. Older clients without the header retain the existing session behavior. Deploy the matching API for request-level profile pinning.

Desktop query cancellation uses request IDs over trusted IPC, with AbortControllers in the main process. AbortSignal objects do not cross Electron's context bridge. Cancelling one request leaves others alone; quitting aborts pending requests.

Playback navigation retains at most 20 stored sessions across profiles and expires dated sessions after 24 hours. Saving prunes old entries before writing, including the bounded memory fallback used when browser storage is blocked. Checkpoints, subtitle choices, and profile-selection storage are separate. An expired playback URL returns to title details for source selection.

Subtitle availability does not change the saved on/off or language preference. Appearance edits preserve that intent even if no tracks are available. Automatic audio-based selection respects an explicit off/language preference and does not save its chosen track as a user preference. `player/tracks.ts` holds these rules as pure functions: `chooseSubtitle`, `chooseAudio` and the names shown for tracks.

Track ids belong to one file. A title override therefore keeps an audio track id beside `preferred_audio_source`, a short hash of the file it came from, and falls back to language and `preferred_audio_kind`. `subtitle_sync` holds offsets under a hash of the video, source file and subtitle file, for the last 40. Older overrides with only a track id or `subtitle_delay_seconds` are read, but those two values are ignored because nothing says which file they were for. Subtitle files are decoded by byte order mark, UTF-8, a specific charset header, then the usual older encoding for the track's language. SubRip, WebVTT and the plain dialogue of SSA/ASS are supported. Only `http(s)` links are read, without cookies, up to 10 MB and for 20 seconds, and patterns in the parser must stay linear because the files come from strangers.
