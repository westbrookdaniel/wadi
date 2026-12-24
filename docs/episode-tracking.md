# Episode metadata tracking

Production deploys apply the schema; elsewhere run `pnpm db:migrate`. The migration adds `episode_catalogs`; it does not alter existing watch history. Rollback can leave this cache table in place.

`GET /api/episodes/series/:id` returns a combined episode list from the account's installed metadata providers. A show's page uses it, falling back to its existing metadata when the endpoint is unavailable. Metadata is cached in Postgres per account, addon, and series for six hours. Revisiting a stale series refreshes its sources; there is no scheduled polling. Changing an addon invalidates its versioned cache, and uninstalling it removes its cache through a foreign key.

Each episode retains alternate provider video IDs, addon IDs, release precision, and any conflicting release dates. Season/episode pairs are deduplicated; unnumbered videos retain their IDs. Watched state and progress are joined from the current profile at request time. The most recent watch action wins when alternate IDs have conflicting states.

Exact timestamps normalize to UTC. Date-only releases retain their date and are considered released only after that UTC day ends. Missing, ambiguous, or contradictory dates have unknown release status. A release date does not establish stream availability.

Provider failures retain previously fetched episodes and mark the response stale. First-time failures return empty source entries with an error.

## New episodes

The bell at the top of the navigation lists episodes that came out lately from saved shows. On a phone the list is behind the middle button of the bar (`apps/frontend/src/features/app-shell/shortcuts.tsx`) and opens as a sheet, without headings for the days, where a line can also be swiped away (`apps/frontend/src/features/catalog/new-episodes*.ts*`, `release-provider.tsx`, `release-feed.ts`).

- **What is listed.** Episodes that are out, by the date rules above, within the chosen number of days, not watched and not cleared. Upcoming episodes never are. Episodes with conflicting dates aren't either, and specials only when that is on. Each show is one line, on the day of its newest episode, and opens the first unwatched one.
- **Spoilers.** The picture, and the title when that was chosen, of an episode nobody has watched or begun follow **Hide spoilers** in Appearance.
- **What is new.** Shows with an episode that came out after the list was last opened. They make up the count and have a dot, which stays until the list closes.
- **Where it is kept.** `new_episodes_opened` and `cleared_episodes`, per profile and in the account download. Neither is a setting, so opening the list never makes a `user_settings` row, which says that a profile has settings of its own. An episode is cleared under every ID addons know it by, so it stays cleared when the order of addons changes. Both can be [restored](development.md#restore-from-wadi). Rows older than 100 days go when something else is cleared, as the list never goes back further than 90, and so do all but the newest 10,000.
- **Requests.** `GET /api/episode-library?releases=1` answers with the releases of up to 50 shows and the bell's state together, from what is already stored. Home, Discover, Watchlists and Search refresh shows without a current catalog, at most four at a time. Other pages ask once, when nothing is known yet. Opening the list asks again if the answer is over a minute old. `PUT /api/new-episodes/opened` and `PUT /api/new-episodes/cleared` save changes.
- **Off.** The switch in Home settings puts `new_episodes` among the hidden rows of Home, where these episodes used to be a row. The release before this one reads it the same way. `showCalendar` is still saved because that release refuses settings without it.

## Film and show pages

Everything is in `apps/frontend/src/features/media/detail`: `title-page.tsx` is the frame both share, `movie-detail.tsx` and `series-detail.tsx` fill it, and `episodes.ts` holds the rules below without any interface.

- **Where a show opens.** A link to an episode or season wins. Otherwise it goes by the last episode they had anything to do with: that one if they stopped in the middle of it, else the next unwatched one after it, or simply the next when they are watching it all again. After a special it goes on where the seasons were left. With none of these, it is the season they last looked at on this device, or the first.
- **On a slow connection** watch history gets 0.8 seconds. Then the page opens on its best guess and corrects that once, when the history arrives. It never does so after the viewer scrolled, pressed or typed anything, or pointed at the episodes (`use-landing.ts`).
- **On a wide screen** the list scrolls in its own panel to that episode. **On a phone** the page is one long scroll, so the list starts at that episode and a small button brings back the ones before it.
- **The line under an episode** is its length, how much is left, or the day it comes out ("Friday" within a week, otherwise "12 Mar"). Length is the viewer's own `duration_seconds` once they have played it, before that the show's usual `runtime`, and blank when neither is known. A played length under a third of the usual one, or over three times it and four hours, was a sample or the wrong file and is not used. Without a usual length, one under five minutes isn't either. `shared/title-meta.js` reads `runtime` for the page and the server alike.
- **The tick** marks an episode watched or not. It is on every row, faint until it is used, and always a full-sized target for touch and the keyboard.
- **Cast and More like this** ask for nothing until the viewer scrolls to them. See [For you](for-you.md#on-a-titles-page).

## Checks

Validation includes real local HTTP providers and disposable PostgreSQL schemas, covering cache hits, stale refresh failure, provider removal, alternate IDs, and profile isolation.
