import { randomUUID } from 'node:crypto';
import { z } from 'zod';

export function createApiRequests(api) {
  const pending = new Map();
  const requestId = z.uuid();
  return {
    async request(path, options = {}) {
      const id = requestId.parse(options.requestId ?? randomUUID());
      if (pending.has(id)) throw new Error('Duplicate request ID');
      const controller = new AbortController();
      const answer = Promise.resolve(api(path, { ...options, signal: controller.signal }));
      pending.set(id, { controller, answer, writes: (options.method ?? 'GET') !== 'GET' });
      try { return await answer; }
      finally { pending.delete(id); }
    },
    cancel(id) { pending.get(requestId.parse(id))?.controller.abort(); },
    /** Settings are saved as they change, so quitting gives a save that is on its way a moment to arrive. */
    async dispose(limit = 2000) {
      const saves = [];
      for (const { controller, answer, writes } of pending.values()) { if (writes) saves.push(answer); else controller.abort(); }
      if (saves.length) await Promise.race([Promise.allSettled(saves), new Promise(resolve => { setTimeout(resolve, limit); })]);
      for (const { controller } of pending.values()) controller.abort();
    },
  };
}
