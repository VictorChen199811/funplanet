import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAdminDocument, rewriteAdminIndexHtml } from '../../web/src/homeScreenHtml.js';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import express from 'express';
import { loadSessions } from './auth/session.js';
import { env } from './env.js';
import { errorHandler } from './http.js';
import { membersRouter } from './routes/members.js';
import { publicRouter } from './routes/public.js';
import { staffRouter, staffViewGuard } from './routes/staff.js';
import { staffAvatarFramesRouter } from './routes/staffAvatarFrames.js';
import { staffCustomTitlesRouter } from './routes/staffCustomTitles.js';
import { staffRankingBarsRouter } from './routes/staffRankingBars.js';
import { staffHallOfFameRouter } from './routes/staffHallOfFame.js';
import { staffRewardsRouter } from './routes/staffRewards.js';
import { staffChallengesRouter } from './routes/staffChallenges.js';
import { staffStampCardRouter } from './routes/staffStampCard.js';
import { staffFeaturesRouter } from './routes/staffFeatures.js';
import { staffDisplaysRouter } from './routes/staffDisplays.js';
import { displayRouter, displayStreamRouter } from './routes/display.js';
import { staffStreamRouter } from './routes/staffStream.js';
import { notifyDisplays } from './services/displayBus.js';
import { createPublicCaches } from './publicCache.js';
import { uploadsRouter, webStatic } from './staticFiles.js';
import { trafficWatchMiddleware } from './trafficWatch.js';
import { rateLimitMiddleware } from './rateLimit.js';
import { getBoard } from './services/matches.js';
import { getPublicConfig } from './services/config.js';
import { listPublicDraws } from './services/draws.js';
import type { EventDraws } from '@funplanet/shared';
import { handle, idParam } from './http.js';

const webDist = fileURLToPath(new URL('../../web/dist/', import.meta.url));

/**
 * API 只給自己的網站用，別的網站的網頁一律拒絕，連讀取也不行。
 * 帶了別的網站 Origin 的請求一律擋（含 GET 與 CORS 預檢），請求不會碰到資料庫。
 * 沒帶 Origin 的寫入請求再看 Sec-Fetch-Site，cross-site 就擋（配合 SameSite=Lax）。
 * 注意：這只擋瀏覽器裡的網頁；直接用程式打 API 的人可以不帶這些標頭，擋不住。
 */
function rejectCrossSite(req: express.Request, res: express.Response, next: express.NextFunction) {
  const origin = req.get('origin');
  const isRead = req.method === 'GET' || req.method === 'HEAD';
  // 讀取只看 Origin：別的網站的網頁用 fetch 讀一定會帶自己的 Origin，照樣擋。
  // 讀取不看 Sec-Fetch-Site，因為 LINE 等 App 內建瀏覽器會把自己網站的請求標成 cross-site，
  // Google 登入跳回 /api/.../google/callback 也是跨站跳轉（不帶 Origin），都不能擋。
  const crossSite = origin ? !isOwnOrigin(req, origin) : !isRead && req.get('sec-fetch-site') === 'cross-site';
  if (!crossSite) return next();
  console.warn(
    `拒絕跨站請求：${req.method} ${req.path}｜Origin ${origin ?? '-'}｜Sec-Fetch-Site ${req.get('sec-fetch-site') ?? '-'}｜Host ${req.get('host') ?? '-'}｜UA ${(req.get('user-agent') ?? '-').slice(0, 160)}`,
  );
  res.status(403).json({ error: '拒絕跨站請求' });
}

function isOwnOrigin(req: express.Request, origin: string) {
  if (origin === env.publicUrl) return true;
  try {
    return new URL(origin).host === req.get('host');
  } catch {
    return false; // 無法解析的 Origin（例如 null）視為跨站
  }
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // 流量暴增時記下熱門路徑與來源，平常不記；放最前面，被擋下的請求也算進去
  if (!env.isTest) app.use(trafficWatchMiddleware());
  // 同一來源太頻繁就限流；預設只觀察不擋，RATE_LIMIT=enforce 才回 429
  if (!env.isTest) app.use(rateLimitMiddleware(env.rateLimitMode));
  app.use('/api', rejectCrossSite);
  // 投屏功能關閉時要看這台瀏覽器有沒有站長登入（站長預覽），cookie 要先解析
  app.use(cookieParser());
  // 投屏的即時推播要在壓縮之前，事件才會立刻送到電視
  app.use('/api/display', displayStreamRouter);
  app.use('/api/staff/stream', staffStreamRouter);
  // board 這類 JSON 壓縮後約剩 1/15，輪詢流量大幅下降
  app.use(compression());
  app.use(express.json({ limit: '100kb' }));
  const caches = createPublicCaches();
  app.locals.publicCaches = caches;
  app.use('/api', (req, res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      res.on('finish', () => {
        if (res.statusCode < 400) {
          caches.clear();
          notifyDisplays();
        }
      });
    }
    next();
  });
  // This response is public and identical for all viewers; no session lookup needed.
  app.get('/api/dojo/events/:id/board', handle(async (req, res) => {
    // no-cache：瀏覽器每次都回來確認，資料沒變時 Express 依 ETag 回 304，不重傳整份 JSON
    res.set('cache-control', 'no-cache');
    const id = idParam(req);
    res.json(await caches.boards.get(id, () => getBoard(id)));
  }));
  // 抽獎結果同樣對所有觀眾都一樣；前台賽事頁輪詢它來播放抽獎動畫
  app.get('/api/dojo/events/:id/draws', handle(async (req, res) => {
    res.set('cache-control', 'no-store');
    const id = idParam(req);
    const draws = await caches.draws.get(id, () => listPublicDraws(id));
    res.json({ draws, now: new Date().toISOString() } satisfies EventDraws);
  }));
  app.get('/api/dojo/config', handle(async (_req, res) => {
    // config 每次要 6 個查詢、會佔滿整個連線池；內容對所有人都一樣
    res.set('cache-control', 'no-cache');
    res.json(await caches.config.get('config', getPublicConfig));
  }));
  // 投屏電視用網址裡的密鑰開啟，不看登入狀態
  app.use('/api/display', displayRouter);
  app.use('/api', loadSessions);
  app.use('/api/dojo', publicRouter);
  app.use('/api/members', membersRouter);
  app.use('/api/staff', staffViewGuard, staffRouter, staffRewardsRouter, staffAvatarFramesRouter, staffCustomTitlesRouter, staffRankingBarsRouter, staffHallOfFameRouter, staffChallengesRouter, staffStampCardRouter, staffFeaturesRouter, staffDisplaysRouter);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: '找不到此 API' });
  });
  app.use('/api', errorHandler);

  app.use('/uploads', uploadsRouter());

  if (existsSync(webDist)) {
    app.use(webStatic(webDist));
    app.get('*', (req, res) => {
      res.set('cache-control', 'no-cache');
      const file = path.join(webDist, 'index.html');
      if (!isAdminDocument(req.path)) {
        res.sendFile(file);
        return;
      }
      res.type('html').send(rewriteAdminIndexHtml(readFileSync(file, 'utf8')));
    });
  }
  app.use(errorHandler);
  return app;
}
