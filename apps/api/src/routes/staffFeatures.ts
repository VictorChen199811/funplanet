import { DASHBOARD_PERIODS, FEATURE_KEYS, GAMES, canViewDashboard } from '@funplanet/shared';
import { Router } from 'express';
import { z } from 'zod';
import { requireStaff } from '../auth/session.js';
import { forbidden, handle, parse } from '../http.js';
import { bettingSummary } from '../services/bets.js';
import { readFeatureSettings, setBetLimits, setFeature, setGameVisible } from '../services/features.js';

export const staffFeaturesRouter = Router();

/* 功能開關在儀表板，下注上限與統計在商城的「下注」頁籤；只有 admin 帳號能看與切換 */
function requireOwner(req: Parameters<typeof requireStaff>[0]) {
  const staff = requireStaff(req, 'admin');
  if (!canViewDashboard(staff)) throw forbidden('這個功能只開放 admin 帳號');
  return staff;
}

staffFeaturesRouter.get(
  '/features',
  handle(async (req, res) => {
    requireOwner(req);
    res.set('cache-control', 'private, no-store').json(await readFeatureSettings());
  }),
);

staffFeaturesRouter.patch(
  '/features',
  handle(async (req, res) => {
    const staff = requireOwner(req);
    const body = parse(z.object({ key: z.enum(FEATURE_KEYS), enabled: z.boolean() }), req.body);
    res.json(await setFeature(staff.id, body.key, body.enabled));
  }),
);

staffFeaturesRouter.patch(
  '/features/bet-limits',
  handle(async (req, res) => {
    const staff = requireOwner(req);
    const limit = z.number().int('上限必須是整數').min(1, '上限至少 1 點').max(10000, '上限最多 10000 點');
    res.json(await setBetLimits(staff.id, parse(z.object({ betMatchLimit: limit, betDailyLimit: limit }), req.body)));
  }),
);

/* 下注統計：總開關關閉後仍可查看 */
staffFeaturesRouter.get(
  '/bets/summary',
  handle(async (req, res) => {
    requireOwner(req);
    const q = parse(z.object({ period: z.enum(DASHBOARD_PERIODS).default('month') }), req.query);
    res.set('cache-control', 'private, no-store').json(await bettingSummary(q.period));
  }),
);

/* 前台顯示的遊戲：關掉的遊戲在前台的賽事列表、排行榜、戰績都不出現；後台照常可以建立與管理 */
staffFeaturesRouter.patch(
  '/features/games',
  handle(async (req, res) => {
    const staff = requireOwner(req);
    const body = parse(z.object({ game: z.enum(GAMES), visible: z.boolean() }), req.body);
    res.json(await setGameVisible(staff.id, body.game, body.visible));
  }),
);
