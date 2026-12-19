import type { RequestHandler } from 'express';
import { clientIp } from './clientIp.js';

/**
 * 流量突然暴增時記下「誰在打、打什麼」。
 * Render 只留 app log，不留每個請求的路徑與來源，12/18 晚上每分鐘 6,000 次的請求查不出是誰。
 * 平常每分鐘幾十到幾百次，什麼都不記；超過門檻的那一分鐘，log 一行熱門路徑、User-Agent 與來源網段。
 */
export const trafficWatch = {
  /** 一分鐘內超過這麼多請求才記；上週最忙的 5 分鐘平均約每分鐘 1,500 次 */
  threshold: 1500,
  windowMs: 60_000,
  top: 5,
};

/** 把路徑裡的 id、檔名收成同一類，例如 /uploads/thumb/bar-xxx.gif → /uploads/thumb/:file */
export function pathGroup(path: string): string {
  const clean = path.split('?')[0]!;
  if (clean.startsWith('/assets/')) return '/assets/:file';
  if (clean.startsWith('/motion/')) return '/motion/:file';
  return clean
    .split('/')
    .map((part) => {
      if (/^\d+$/.test(part)) return ':id';
      if (/^[a-z]+-[A-Za-z0-9_-]{8,}\.(?:png|jpe?g|webp|gif)$/.test(part)) return ':file';
      if (part.length > 40) return ':token';
      return part;
    })
    .join('/');
}

/** 只留網段，不記完整 IP：IPv4 留前三段，IPv6 留前三組 */
export function ipPrefix(ip: string | undefined): string {
  if (!ip) return '?';
  const v4 = ip.replace(/^::ffff:/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) return `${v4.split('.').slice(0, 3).join('.')}.x`;
  return `${ip.split(':').slice(0, 3).join(':')}::/48`;
}

function shortAgent(agent: string | undefined): string {
  if (!agent) return '(無)';
  return agent.length > 80 ? `${agent.slice(0, 80)}…` : agent;
}

function topOf(counts: Map<string, number>, n: number): string {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([key, count]) => `${key} ${count}`)
    .join('、');
}

interface Window {
  total: number;
  bytes: number;
  paths: Map<string, number>;
  agents: Map<string, number>;
  sources: Map<string, number>;
  statuses: Map<string, number>;
}

const fresh = (): Window => ({ total: 0, bytes: 0, paths: new Map(), agents: new Map(), sources: new Map(), statuses: new Map() });
const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);

/** 回傳中介層與 flush（測試用）；log 預設寫 console.warn */
export function createTrafficWatch(log: (line: string) => void = (line) => console.warn(line)) {
  let current = fresh();

  const flush = () => {
    const window = current;
    current = fresh();
    if (window.total < trafficWatch.threshold) return;
    const n = trafficWatch.top;
    log(
      `流量偏高：${Math.round(trafficWatch.windowMs / 1000)} 秒內 ${window.total} 次請求、約 ${Math.round(window.bytes / 1_000_000)} MB｜` +
        `路徑 ${topOf(window.paths, n)}｜狀態 ${topOf(window.statuses, n)}｜UA ${topOf(window.agents, n)}｜來源 ${topOf(window.sources, n)}`,
    );
  };

  const middleware: RequestHandler = (req, res, next) => {
    const window = current;
    window.total += 1;
    bump(window.paths, pathGroup(req.path));
    bump(window.agents, shortAgent(req.get('user-agent')));
    bump(window.sources, ipPrefix(clientIp(req)));
    res.on('finish', () => {
      bump(window.statuses, String(res.statusCode));
      const length = Number(res.getHeader('content-length'));
      if (Number.isFinite(length)) window.bytes += length;
    });
    next();
  };

  return { middleware, flush };
}

/** 正式站用：每分鐘結算一次 */
export function trafficWatchMiddleware(): RequestHandler {
  const watch = createTrafficWatch();
  setInterval(watch.flush, trafficWatch.windowMs).unref();
  return watch.middleware;
}
