# Channels

A channel is a timetable over things the profile's addons already offer. Nothing is broadcast and nothing runs while nobody is looking.

## Where it runs

| File in `apps/frontend/server` | Job |
| --- | --- |
| `schedule.js` | Pure: a list of titles, an order, slots and a time in, a week of programmes out. |
| `channel-titles.js` | Turns shows, films and watchlists into episodes and lengths, a few lookups at a time. |
| `ready-channels.js` | Pure: which made-for-you channels a profile gets, from its taste. |
| `channels.js` | The endpoints and the saved channels. |

The page is `apps/frontend/src/features/channels`, in its own file and loaded only under `/channels`. It is not one of the pages fetched ahead while the browser is idle.

`GET /api/channels` only reads the database. `POST /api/channels/refresh` tops up the schedules while the guide is open: at most ten lookups, two at a time, twelve seconds. It says how many titles are `pending`, and the page asks again until there are none.

## The timetable

- A week is written ahead and topped up when less than six days are left. A channel that waits only needs two days. A day of the past is kept, up to 1,000 programmes. Programmes run back to back and nothing is cut off.
- **Shuffle** goes through everything once before repeating. **In order** starts each show at the first episode. **Where I'm up to** starts at the first unwatched one.
- Lengths come from the episode, then the title, then an estimate (110 minutes for a film, 45 for an episode, 25 in genres with short ones). Once something has played, its real length is saved and used from then on. A clip under five minutes in place of something at least four times as long is a provider's notice, not a length.
- A **time slot** plays its own shows on chosen days at a time in the channel's own time zone. If the programme before it runs over, the slot starts late, and so do any slots that fell due behind it. Clock changes and midnight are handled.
- Editing or reshuffling rewrites what is ahead, never what is on now.
- A channel that **waits for you** has its own clock, stopped where the viewer left it. It has no time slots.

## Made for you

**For You** starts with the next episode of a show in progress, then the day's picks (see `for-you.md`), and waits for the viewer. A show removed from Continue Watching stays off it until another episode is seen. Three more come from the genres and lengths watched most, and there are always three as long as the catalogs can fill them: when one is kept, another takes its place and the rest stay as they are. After the usual kinds come any others the catalogs have, with news and talk shows last. A kept kind is not made again until the kept channel is deleted. When the catalogs cannot fill three, they are asked again after ten minutes, or at once when an addon changes. A new profile gets general ones. Once a week they get new titles, and one that can no longer be filled goes. **Made for you channels** under Settings → Home turns them all off. While they are off, a new channel can take the number of a hidden one. **Keep this channel** makes a normal, editable copy and leaves the name behind.

## Tuning in

Up, Down, Page Up, Page Down and number keys move through the channel list while the current channel keeps playing. A source is only looked for after one second on a channel, because asking can start a download on the viewer's provider account. Channels passed on the way are never asked about.

The first source the automatic picker accepts is used, joined at the time the source was found. When the player knows the real length the timetable is corrected, and if the programme had in fact ended the next one starts. At the end the next programme plays from its beginning. If nothing works, the page says so and offers the next programme, another channel, or another try. The same happens at the end of a provider's notice (see above): going on by itself would run through the whole channel, asking for a stream for every programme. Nothing is saved from a notice.

After three hours without input, the end of a programme asks "Are you still watching?" instead of starting the next one (see `playback-experience.md`). The programme is already over for the server by then, so a channel that waits keeps its place at the start of the next one. The player is closed while it asks. **Keep watching** joins whatever is on by then.

When videos play in another app, a channel gets a screen of its own that opens that app on a press and is there on the way back. The link is kept only in the tab's session storage.

A phone may close Wadi while the other app covers it. So on phones and tablets the device also remembers the profile, the channel, the programme and the times, never the link. When Wadi next starts on its start page, it opens that channel with Home behind it. This lapses 30 minutes after the programme could have been finished, or six hours after it was opened. It is forgotten as soon as any other page or channel is opened. Nothing is looked for or played until a press.

When a programme can't be played, the screen lists the sources that were tried and why each failed, and offers the full list of sources, the title's own page, what is on next and other channels. A provider's notice is listed there too. When nothing was tried, it says whether the addons had nothing, didn't answer, or only had sources Wadi wouldn't pick, which the viewer can then choose from. While that list is open Wadi doesn't pick one itself. A source chosen after the programme's time has run out plays from the beginning.

**Details**, in the guide and while watching, opens the title's page on that episode, and Back returns to the channel. A channel that waits carries on from its place, and one that keeps going is joined where it is by then. A channel that opens another app doesn't open it again by itself.

Changing source keeps the place in the programme. A channel sent to a TV starts there from the same place. What the TV says is ignored until it has loaded the programme, because until then it is still talking about the one before. It only says how far it has got, so the next programme is sent when the last second and a half is reached.

## History

Playing on a channel never writes a saved position or adds to Continue Watching. Reaching the end of a programme after seeing at least half of it marks it watched.

`PlaybackTarget.channel` and `player/channel-playback.ts` are the whole connection to the player.

## Limits

30 channels for each profile, 50 titles in a channel (from a long watchlist, the ones added last), 20 slots, 10 titles in a slot. Everything belongs to one profile and goes with it when the profile or account is deleted. Channels are in the account export.
