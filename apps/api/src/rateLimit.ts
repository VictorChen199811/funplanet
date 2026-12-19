import type { RequestHandler } from 'express';
import { clientIp } from './clientIp.js';
import { ipPrefix } from './trafficWatch.js';

/**
 * 同一個來源一分鐘內打太多次就回 429。
 *
 * 來源怎麼算：比賽現場大家連同一個 Wi‑Fi，對外是同一個 IP，只看 IP 會一起被擋。
 * 所以主要以「IP + User-Agent」當一個來源（不同手機、瀏覽器版本多半不同），
 * 另外對單一 IP 設一個高很多的總上限，擋住換 User-Agent 的程式。
 *
 * 門檻（每分鐘）：一支手機開著賽事頁輪詢，API 約每分鐘 25 次；第一次開排行榜約 100 張圖，之後瀏覽器快取一年。
 *   - API：同一來源 1,200 次（約 50 支同型手機一起輪詢）
 *   - 圖片與其他檔案：同一來源 3,000 次
 *   - 同一個 IP 全部加起來：6,000 次
 * 健康檢查、投屏和後台的即時推播連線不算。
 *
 * mode：
 *   - observe（預設）：不擋，只在超過門檻時記 log，並每小時記一次來源分布，確認 Render 給的 IP 是真的訪客 IP
 *   - enforce：超過就回 429
 *   - off：完全不管
 */
export const rateLimits = {
  windowMs: 60_000,
  api: 1200,
  files: 3000,
  perIp: 6000,
  /** 一分鐘內最多追蹤這麼多來源，超過的併成一筆，避免換 User-Agent 灌爆記憶體 */
  maxKeys: 20_000,
};

export type RateLimitMode = 'off' | 'observe' | 'enforce';

const EXEMPT = [/^\/api\/dojo\/config$/, /^\/api\/display\/[^/]+\/stream$/, /^\/api\/staff\/stream(?:\/|$)/];

type Kind = 'api' | 'files';

interface Window {
  byKey: Map<string, { api: number; files: number }>;
  byIp: Map<string, number>;
  /** 這一分鐘已經記過 log 的來源，同一來源一分鐘只記一次 */
  logged: Set<string>;
}

const fresh = (): Window => ({ byKey: new Map(), byIp: new Map(), logged: new Set() });

function shortAgent(agent: string | undefined): string {
  if (!agent) return '(無)';
  return agent.length > 60 ? `${agent.slice(0, 60)}…` : agent;
}

export function createRateLimit(options: { mode: RateLimitMode; log?: (line: string) => void; now?: () => number }) {
  const log = options.log ?? ((line: string) => console.warn(line));
  const now = options.now ?? Date.now;
  let windowStart = now();
  let current = fresh();
  // 每小時的觀察摘要
  const hour = { ips: new Set<string>(), keys: 0, maxApi: 0, maxFiles: 0, maxIp: 0, limited: 0 };

  const rollWindow = () => {
    for (const counts of current.byKey.values()) {
      hour.maxApi = Math.max(hour.maxApi, counts.api);
      hour.maxFiles = Math.max(hour.maxFiles, counts.files);
    }
    for (const total of current.byIp.values()) hour.maxIp = Math.max(hour.maxIp, total);
    hour.keys = Math.max(hour.keys, current.byKey.size);
    current = fresh();
  };

  const summary = () => {
    rollWindow();
    if (options.mode !== 'off' && hour.ips.size > 0) {
      log(
        `限流摘要（${options.mode === 'enforce' ? '已啟用' : '觀察中'}）：過去一小時 ${hour.ips.size} 個不同網段；` +
          `單一分鐘最多 ${hour.keys} 個來源；單一來源每分鐘最多 API ${hour.maxApi} 次、檔案 ${hour.maxFiles} 次；` +
          `單一 IP 每分鐘最多 ${hour.maxIp} 次；超過門檻 ${hour.limited} 次`,
      );
    }
    hour.ips.clear();
    hour.keys = hour.maxApi = hour.maxFiles = hour.maxIp = hour.limited = 0;
  };

  const middleware: RequestHandler = (req, res, next) => {
    if (options.mode === 'off' || EXEMPT.some((re) => re.test(req.path))) return next();
    const t = now();
    if (t - windowStart >= rateLimits.windowMs) {
      rollWindow();
      windowStart = t - ((t - windowStart) % rateLimits.windowMs);
    }
    const ip = clientIp(req);
    const agent = req.get('user-agent') ?? '';
    let key = `${ip} ${agent}`;
    if (!current.byKey.has(key) && current.byKey.size >= rateLimits.maxKeys) key = 'overflow';
    const kind: Kind = req.path.startsWith('/api/') ? 'api' : 'files';
    const counts = current.byKey.get(key) ?? { api: 0, files: 0 };
    counts[kind] += 1;
    current.byKey.set(key, counts);
    const ipTotal = (current.byIp.get(ip) ?? 0) + 1;
    current.byIp.set(ip, ipTotal);
    hour.ips.add(ipPrefix(ip));

    const limit = kind === 'api' ? rateLimits.api : rateLimits.files;
    const over = counts[kind] > limit ? `${kind === 'api' ? 'API' : '檔案'}超過 ${limit} 次` : ipTotal > rateLimits.perIp ? `同一 IP 超過 ${rateLimits.perIp} 次` : null;
    if (!over) return next();

    hour.limited += 1;
    const logKey = `${key}|${over}`;
    if (!current.logged.has(logKey)) {
      current.logged.add(logKey);
      log(`限流（${options.mode === 'enforce' ? '已擋' : '觀察中，未擋'}）：${ipPrefix(ip)} ${shortAgent(agent)} 本分鐘${over}，路徑 ${req.path}`);
    }
    if (options.mode !== 'enforce') return next();
    const retryAfter = Math.max(1, Math.ceil((windowStart + rateLimits.windowMs - t) / 1000));
    res.set('retry-after', String(retryAfter)).set('cache-control', 'no-store');
    if (kind === 'api') res.status(429).json({ error: '請求太頻繁，請稍後再試' });
    else res.status(429).type('text').send('Too Many Requests');
  };

  return { middleware, summary };
}

/** 正式站用：每小時記一次摘要 */
export function rateLimitMiddleware(mode: RateLimitMode): RequestHandler {
  const limiter = createRateLimit({ mode });
  if (mode !== 'off') console.log(`限流模式：${mode === 'enforce' ? '已啟用（超過門檻回 429）' : mode === 'observe' ? '觀察中（只記 log，不擋）' : '關閉'}`);
  setInterval(limiter.summary, 60 * 60 * 1000).unref();
  return limiter.middleware;
}
