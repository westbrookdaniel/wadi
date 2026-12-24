import { z } from 'zod';
import { topSources } from '../shared/top-of-home.js';
// Which made-for-you features a profile wants, read from its saved Home layout.
// Whether they are at the top of Home is said there, so there is no second switch to contradict it.
export const madeForYouSchema = z.object({ search: z.boolean().default(true), channels: z.boolean().default(true) });
export function madeForYou(layoutJson) {
  let layout = {};
  try { layout = JSON.parse(layoutJson ?? '{}') ?? {}; } catch { /* Defaults apply. */ }
  return { home: topSources(layout.hero).some(source => source.on && source.key === 'auto'), search: layout.madeForYou?.search !== false, channels: layout.madeForYou?.channels !== false };
}
