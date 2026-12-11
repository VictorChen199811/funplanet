import type { Request, Response } from 'express';
import { Router } from 'express';
import { loadSessions } from '../auth/session.js';
import { handle } from '../http.js';
import { displaySnapshot, screenByToken, touchScreen } from '../services/display.js';
import { onDisplayChange } from '../services/displayBus.js';
import { featureEnabled, requireFeatureFor } from '../services/features.js';

/** 心跳間隔：比一般 proxy 的閒置逾時（約 60 秒）短，連線才不會被切斷 */
const HEARTBEAT_MS = 25_000;

function tokenParam(req: Request): string {
  return String(req.params.token ?? '');
}

/**
 * 投屏電視用網址裡的密鑰開啟，不需登入；網址重新產生後一律 404。
 * 功能關閉時電視看不到，只有同一個瀏覽器登入了站長後台才能預覽（preview 為 true）。
 */
async function screenOf(req: Request, res: Response) {
  let preview = false;
  if (!(await featureEnabled('display'))) {
    // 只有功能關閉時才查登入狀態，平常電視不多花一次查詢
    await new Promise<void>((resolve, reject) => void loadSessions(req, res, (err?: unknown) => (err ? reject(err) : resolve())));
    await requireFeatureFor('display', req.staff);
    preview = true;
  }
  return { screen: await screenByToken(tokenParam(req)), preview };
}

/**
 * 即時推播（Server-Sent Events）：有任何寫入就送一個 changed，電視收到後重抓 snapshot。
 * 要掛在 compression 之前，事件才會立刻送出、不被壓縮緩衝。
 */
export const displayStreamRouter = Router();

displayStreamRouter.get(
  '/:token/stream',
  handle(async (req: Request, res: Response) => {
    const { screen, preview } = await screenOf(req, res);
    // 站長預覽不算電視連線，不更新「最後連線」
    if (!preview) await touchScreen(screen.id);
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      // Render / nginx 不要緩衝這條回應
      'x-accel-buffering': 'no',
    });
    res.write('retry: 3000\n\nevent: hello\ndata: {}\n\n');
    const off = onDisplayChange(() => res.write('event: changed\ndata: {}\n\n'));
    const beat = setInterval(() => {
      res.write(': ping\n\n');
      if (!preview) void touchScreen(screen.id).catch(() => undefined);
    }, HEARTBEAT_MS);
    req.on('close', () => {
      off();
      clearInterval(beat);
    });
  }),
);

export const displayRouter = Router();

displayRouter.get(
  '/:token',
  handle(async (req, res) => {
    const { screen, preview } = await screenOf(req, res);
    if (!preview) void touchScreen(screen.id).catch(() => undefined);
    res.set('cache-control', 'no-store').set('x-robots-tag', 'noindex').json({ ...(await displaySnapshot(screen)), preview });
  }),
);
