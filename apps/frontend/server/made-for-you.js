import { z } from 'zod';
// Which made-for-you features a profile wants, read from its saved Home layout.
// The top of Home has one value, so there is nothing for a second switch to contradict:
// hero.source is 'auto' (For you), 'first' (first available catalog) or a row key,
// and hero.hidden turns it off.
export const madeForYouSchema = z.object({ search: z.boolean().default(true), channels: z.boolean().default(true) });
export function madeForYou(layoutJson) {
  let layout = {};
  try { layout = JSON.parse(layoutJson ?? '{}') ?? {}; } catch { /* Defaults apply. */ }
  return { home: !layout.hero?.hidden && (layout.hero?.source ?? 'auto') === 'auto', search: layout.madeForYou?.search !== false, channels: layout.madeForYou?.channels !== false };
}
