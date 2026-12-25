import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';

const lookFields = { size: z.number().int().min(80).max(150), background: z.string().regex(/^#[0-9a-f]{6}$/i) };
/** What the page may change about its window: its zoom in percent, and its colour while a page loads. */
export const lookSchema = z.object(lookFields).partial().strict();

const reopenSchema = z.object({ path: z.string().regex(/^\/(?!\/)[^\s?#\\]*$/), fullscreen: z.boolean() });
const attemptsSchema = z.object({ version: z.string(), count: z.number().int().positive() });

/** What has to be known before the page has loaded. Everything else is kept by the page itself. */
export async function openDesktopSettings(file) {
  let saved = {};
  try { saved = JSON.parse(await readFile(file, 'utf8')) ?? {}; } catch { /* First launch. */ }
  const read = (name, fallback) => lookFields[name].safeParse(saved[name]).data ?? fallback;
  const values = { startFullscreen: saved.startFullscreen === true, size: read('size', 100), background: read('background', '#0c0e12'),
    // Where to open once after a restart, and how often an update was tried. That it worked shows in Wadi's own version.
    reopen: reopenSchema.safeParse(saved.reopen).data, updateAttempts: attemptsSchema.safeParse(saved.updateAttempts).data };
  let writing = Promise.resolve();
  return {
    values,
    /** One at a time, so that two changes never lose each other. */
    save(changes) {
      const write = writing.then(async () => {
        if (Object.entries(changes).every(([name, value]) => values[name] === value)) return;
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, JSON.stringify({ ...values, ...changes }));
        Object.assign(values, changes);
      });
      writing = write.catch(() => {});
      return write;
    },
  };
}
