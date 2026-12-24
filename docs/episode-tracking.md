# Episode metadata tracking

Production deploys apply the schema; elsewhere run `pnpm db:migrate`. The migration adds `episode_catalogs`; it does not alter existing watch history. Rollback can leave this cache table in place.

`GET /api/episodes/series/:id` returns a combined episode list from the account's installed metadata providers. A show's page uses it, falling back to its existing metadata when the endpoint is unavailable. Metadata is cached in Postgres per account, addon, and series for six hours. Revisiting a stale series refreshes its sources; there is no scheduled polling. Changing an addon invalidates its versioned cache, and uninstalling it removes its cache through a foreign key.

Each episode retains alternate provider video IDs, addon IDs, release precision, and any conflicting release dates. Season/episode pairs are deduplicated; unnumbered videos retain their IDs. Watched state and progress are joined from the current profile at request time. The most recent watch action wins when alternate IDs have conflicting states.

Exact timestamps normalize to UTC. Date-only releases retain their date and are considered released only after that UTC day ends. Missing, ambiguous, or contradictory dates have unknown release status. A release date does not establish stream availability.

Provider failures retain previously fetched episodes and mark the response stale. First-time failures return empty source entries with an error. New home rows, badges, a calendar, auto-pick, and autoplay are deferred for review.

## Film and show pages

Everything is in `apps/frontend/src/features/media/detail`: `title-page.tsx` is the frame both share, `movie-detail.tsx` and `series-detail.tsx` fill it, and `episodes.ts` holds the rules below without any interface.

- **Where a show opens.** A link to an episode or season wins. Otherwise it is where the viewer is up to: the episode they stopped in the middle of, else the next unwatched one after the last they watched. With neither, it is the season they last looked at on this device, or the first. Watch history gets at most 0.8 seconds to arrive before the page settles, and nothing that arrives later moves the viewer.
- **On a wide screen** the list scrolls in its own panel to that episode. **On a phone** the page is one long scroll, so the list starts at that episode and a small button brings back the ones before it.
- **The line under an episode** is its length, how much is left, or the day it comes out ("Friday" within a week, otherwise "12 Mar"). Length is the viewer's own `duration_seconds` once they have played it, before that the show's usual `runtime`, and blank when neither is known. `shared/title-meta.js` reads `runtime` for the page and the server alike.
- **The tick** marks an episode watched or not. It is on every row, faint until it is used, and always a full-sized target for touch and the keyboard.
- **Cast and More like this** ask for nothing until the viewer scrolls to them. See [For you](for-you.md#on-a-titles-page).

## Checks

Validation includes real local HTTP providers and disposable PostgreSQL schemas, covering cache hits, stale refresh failure, provider removal, alternate IDs, and profile isolation.
