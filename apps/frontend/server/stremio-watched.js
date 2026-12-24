// Which episodes someone has seen, the way Stremio writes it: "<last seen episode>:<its place>:<bits>", with one
// bit for every episode in order, zlib and base64. From stremio-core's `stremio-watched-bitfield` and `library_item.rs`.
import { inflateSync } from 'node:zlib';

/** Enough for 32,768 episodes, however little it was packed into. */
const MAX_BYTES = 4096;

/** Null when it cannot be read, or says nothing was seen. */
export function readWatched(value) {
  const parts = value.split(':'), packed = parts.pop(), length = Number(parts.pop()), anchor = parts.join(':');
  if (!anchor || anchor === 'undefined' || !Number.isInteger(length) || length < 1 || length > MAX_BYTES * 8) return null;
  try {
    const bits = inflateSync(Buffer.from(packed, 'base64'), { maxOutputLength: MAX_BYTES });
    return bits.some(Boolean) ? { anchor, length, bits } : null;
  } catch { return null; }
}

const order = (a, b) => a < b ? -1 : Number(a > b);
/** Stremio's own order, which the bits follow. An episode without a number comes first. */
const place = ({ season, episode, released }) => [...season === null || episode === null ? [-1, -1] : [season, episode], Date.parse(released) || -Infinity];

/**
 * Ids of the seen episodes, in order, or null when the last one seen is not in this list. New episodes may have been
 * added anywhere since, so the bits are counted from that one.
 */
export function watchedEpisodes({ anchor, length, bits }, episodes) {
  // An episode listed twice has one bit, where it came first.
  const met = new Set(), ids = episodes.filter(({ id }) => !met.has(id) && met.add(id)).map(episode => ({ id: episode.id, at: place(episode) }))
    .sort((a, b) => order(a.at[0], b.at[0]) || order(a.at[1], b.at[1]) || order(a.at[2], b.at[2])).map(({ id }) => id);
  const found = ids.indexOf(anchor);
  if (found < 0) return null;
  const moved = length - 1 - found;
  return ids.filter((_, index) => { const bit = index + moved; return bit >= 0 && bits[bit >> 3] >> (bit & 7) & 1; });
}
