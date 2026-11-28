import type { EventDraw, EventSummary, HallOfFameBoard, HallOfFameCategory } from '@funplanet/shared';
import type { Request } from 'express';
import { createReadCache } from './httpCache.js';
import type { getPublicConfig } from './services/config.js';
import type { EventDetailBase } from './services/events.js';
import type { getBoard } from './services/matches.js';

/**
 * 前台公開資料對所有觀眾都一樣，快取 1 秒讓同時進場的人共用同一次查詢。
 * 任何成功的寫入都會整份清掉，所以不會看到超過一次寫入前的舊資料。
 */
export function createPublicCaches() {
  const caches = {
    boards: createReadCache<number, Awaited<ReturnType<typeof getBoard>>>(1000, 64),
    config: createReadCache<'config', Awaited<ReturnType<typeof getPublicConfig>>>(1000, 1),
    eventLists: createReadCache<string, EventSummary[]>(1000, 64),
    eventDetails: createReadCache<number, EventDetailBase>(1000, 64),
    draws: createReadCache<number, EventDraw[]>(1000, 64),
    hallOfFame: createReadCache<HallOfFameCategory, HallOfFameBoard>(1000, 2),
  };
  return {
    ...caches,
    clear() {
      for (const cache of Object.values(caches)) cache.clear();
    },
  };
}

export type PublicCaches = ReturnType<typeof createPublicCaches>;

export function publicCaches(req: Request): PublicCaches {
  return req.app.locals.publicCaches as PublicCaches;
}
