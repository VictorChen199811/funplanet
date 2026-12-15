import type { Request, Response } from 'express';
import { Router } from 'express';
import { loadSessions, requireStaff } from '../auth/session.js';
import { handle } from '../http.js';
import { onDisplayChange } from '../services/displayBus.js';

/** 心跳間隔：比一般 proxy 的閒置逾時（約 60 秒）短，連線才不會被切斷 */
const HEARTBEAT_MS = 25_000;

/**
 * 後台的即時推播（Server-Sent Events）：和投屏共用同一個通知，有任何寫入就送一個 changed，
 * 後台頁面收到後重抓自己的資料。事件本身不帶資料，只要是登入的工作人員都能連。
 * 要掛在 compression 之前，事件才會立刻送出、不被壓縮緩衝；所以登入狀態在這裡自己查。
 */
export const staffStreamRouter = Router();

staffStreamRouter.get(
  '/',
  handle(async (req: Request, res: Response) => {
    await new Promise<void>((resolve, reject) => void loadSessions(req, res, (err?: unknown) => (err ? reject(err) : resolve())));
    requireStaff(req);
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      // Render / nginx 不要緩衝這條回應
      'x-accel-buffering': 'no',
    });
    res.write('retry: 3000\n\nevent: hello\ndata: {}\n\n');
    const off = onDisplayChange(() => res.write('event: changed\ndata: {}\n\n'));
    const beat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
    req.on('close', () => {
      off();
      clearInterval(beat);
    });
  }),
);
