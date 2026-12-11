import type { Request, Response } from 'express';
import { Router } from 'express';
import { handle } from '../http.js';
import { displaySnapshot, screenByToken, touchScreen } from '../services/display.js';
import { onDisplayChange } from '../services/displayBus.js';
import { requireFeature } from '../services/features.js';

/** 心跳間隔：比一般 proxy 的閒置逾時（約 60 秒）短，連線才不會被切斷 */
const HEARTBEAT_MS = 25_000;

function tokenParam(req: Request): string {
  return String(req.params.token ?? '');
}

/** 投屏電視用網址裡的密鑰開啟，不需登入；功能關閉或網址重新產生後一律 404 */
async function screenOf(req: Request) {
  await requireFeature('display');
  return screenByToken(tokenParam(req));
}

/**
 * 即時推播（Server-Sent Events）：有任何寫入就送一個 changed，電視收到後重抓 snapshot。
 * 要掛在 compression 之前，事件才會立刻送出、不被壓縮緩衝。
 */
export const displayStreamRouter = Router();

displayStreamRouter.get(
  '/:token/stream',
  handle(async (req: Request, res: Response) => {
    const screen = await screenOf(req);
    await touchScreen(screen.id);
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
      void touchScreen(screen.id).catch(() => undefined);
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
    const screen = await screenOf(req);
    void touchScreen(screen.id).catch(() => undefined);
    res.set('cache-control', 'no-store').set('x-robots-tag', 'noindex').json(await displaySnapshot(screen));
  }),
);
