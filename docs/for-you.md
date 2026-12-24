# For you

Wadi picks up to 18 titles a day for each profile. The first six with artwork are at the top of Home, alone or [between other sources](#top-of-home), one row of them is **Suggested** on an empty Search page, and the For You channel starts from them. The same saved list feeds all three.

## Where it runs

On the server, in `apps/frontend/server`:

| File | Job |
| --- | --- |
| `title-facts.js` | Reads genres, people, country, rating, popularity, length and dates out of whatever shape an addon sends. |
| `ranking.js` | Pure: titles + history + day in, ordered picks with reasons out. All rules and weights are here. |
| `library.js` | The only place that calls addons for this. Keeps catalog copies and facts, and bounds the work. |
| `picks.js` | The endpoints and the saved list. |

`GET /api/picks` only reads the database, so it never waits for an addon. When it says `stale`, the page asks for `POST /api/picks/refresh` once it has settled (five seconds on Home, at once on Search if there are no picks yet) and keeps the result for the next visit. Nothing on screen is swapped. The viewer's own date is sent along, so picks change overnight for them.

Home starts from the picks it had last time: from this visit, or from the copy of the last one that `src/api/last-visit.ts` keeps on the device for one session and one profile. Fresh picks arriving behind it are used the next time Home opens. The copy holds twelve titles, and none when they are not at the top of Home. A title that is started, saved or turned down leaves it at once (`src/api/known-titles.ts`).

With nothing to start from, Home waits at most two seconds for saved picks, then uses the first catalog, unless something else is chosen too. The first visit of a new profile does the same while its picks are made.

## Top of Home

Settings → Home → Top of Home lists what feeds the banner: Made for you, any catalog and any watchlist, each with a switch and in the viewer's order. `src/features/catalog/top-of-home.ts` takes one title from each in turn, six in all, without doubles.

- **Loading.** Only the first six sources that are on are asked, and another when one of those has nothing. They share their requests with the rows below. One that has not answered keeps its places as empty dots, so whoever answers first is shown where it belongs and nothing moves when the others follow.
- **What was first shown stays** while the page is open. Newer titles are used the next time Home opens, as with picks. A source that failed is shown as soon as it does answer, if nothing else is there by then.
- **Failing, empty or missing sources** are skipped. When that leaves nothing, the first catalog is shown, except when only empty watchlists are chosen: then there is no banner. The page offers to remove what is gone.
- **Above the title** stands a pick's own reason, or the name of the catalog or list.
- **As rows too.** With that off, the chosen catalogs and lists are left out below for as long as they are on. The order, switches and types of those rows are kept.

## Limits

A refresh reads at most six catalogs (60 titles each) and looks up at most six titles from history, two at a time, five seconds each, twelve seconds in all. Catalog copies last 20 hours; one that fails keeps its last good copy and is retried after ten minutes. Titles without facts are tried again after a week. Adult addons are skipped.

## On a title's page

| Endpoint | Answer |
| --- | --- |
| `GET /api/titles/:type/:id/similar?day=` | Up to 14 titles like this one. |
| `GET /api/people/:name/titles?day=` | Up to 36 titles someone is in, newest first. |

Both use the same catalog copies, facts, limits and adult-addon rule as the channel maker. **Similar** leaves out the title itself, films already seen and anything dismissed, and needs more in common than a broad genre. It makes at most five lookups. **A person's titles** come from addon searches for the name, kept only when the title's own cast or director has it, and include what was already seen. One request makes at most eight lookups; `pending` says how many titles are still unchecked, and the page asks up to five times. A lookup asks a second addon only when the first has no answer. None starts after six seconds, and each call is given up after five. Search pages and catalog copies are kept for 20 hours, so a second look calls nobody. Facts are kept for the latest 1,000 titles that nobody on the account watched, saved or dismissed, and episode lists found on the way are not kept.

The page asks for similar titles only when the viewer scrolls down to them, and for a person's titles only when that person is pressed. A section with nothing in it is left out, which is also what happens with a server from before these existed.

## Rules

- **Taste.** Finishing a film or show counts 1, saving 0.5. Stopping in the first quarter and leaving it for two weeks counts −0.35, "Not for me" −0.25. Removing a title from Continue Watching before halfway counts −0.15, and it does not come back as a pick. A place an import put away counts for nothing. Everything halves after 60 days. A long series counts like one finished film, however many episodes were seen.
- **Match.** Half how well a title fits the whole taste, half how close it is to one liked title, using genres weighed by how rare they are. A shared director or actor adds to it. Rating (up to 7.5; higher counts no more) and place in the catalog add a little, and matter more while little is known. Among equally good titles, each profile has its own lasting order, so the same famous few do not come up for everyone.
- **Mix.** Neither films nor series exceed two thirds, near-identical titles push each other down, one title per franchise.
- **Left out.** Anything started, finished, saved or dismissed; unreleased titles; ratings under 5; unrated titles in catalogs that normally rate.
- **Something different.** The fifth pick is a well-rated title a little outside their taste. It changes daily and differs between profiles.
- **Reasons** can name a shared director or actor. "Because you finished…" appears only when both are films or both are series, their mood matches (comedy, horror, romance, animation, family, documentary), and they share something more specific than action, adventure, comedy or drama, or belong to the same franchise. Otherwise a pick may name a genre they watch a lot of, or say nothing. A new profile gets none.

## Settings

`browse_layout_json` holds the choices, per profile:

```json
{ "hero": { "hidden": false, "source": "auto", "rotate": true, "keepRows": true, "sources": [{ "key": "auto", "on": true }, { "key": "watchlist:…", "on": true }] }, "madeForYou": { "search": true, "channels": true } }
```

`hero.sources` is what the top of Home may show, in order: `auto` is Made for you, `first` is the first available catalog, anything else is a row key. `hidden` and `source` repeat the first one that is on, for the release before this one. That release changes only those two, or drops `sources`, so `shared/top-of-home.js` lets them win where they disagree. Always read the list through it. `src/features/for-you/preferences.ts` has the two switches beside it. With everything off, nothing is ranked or fetched. An app from before these switches saves the layout without `madeForYou`; the server then keeps what was chosen.

The account export includes each profile's picks and the titles it turned down. Both go with the profile or the account.
