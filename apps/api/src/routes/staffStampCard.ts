import { STAMP_DAYS_MAX } from '@funplanet/shared';
import { Router } from 'express';
import { z } from 'zod';
import { requireStaff } from '../auth/session.js';
import { handle, idParam, parse } from '../http.js';
import { stampDayStart } from '@funplanet/domain';
import { requireFeatureFor } from '../services/features.js';
import { createStampTier, deleteStampTier, setStampCardStart, staffStampCard, updateStampTier } from '../services/stampCard.js';

export const staffStampCardRouter = Router();

const tierSchema = z.object({
  days: z.number().int('天數必須是整數').min(1, '天數門檻至少 1').max(STAMP_DAYS_MAX, `天數門檻最多 ${STAMP_DAYS_MAX}`),
  points: z.number().int('點數必須是整數').min(0, '點數不能是負數').max(10000, '點數最多 10000').default(0),
  decoration: z
    .object({ kind: z.enum(['avatarFrame', 'customTitle', 'rankingBar']), id: z.string().trim().min(1).max(200) })
    .nullable()
    .default(null),
  productId: z.number().int().positive().nullable().default(null),
});

/* 簽到表的獎勵設定：只有管理員；功能關閉時站長仍可先設定，會員那邊照樣看不到 */
staffStampCardRouter.use('/stamp-card', handle(async (req, _res, next) => {
  await requireFeatureFor('stampCard', requireStaff(req, 'admin'));
  next();
}));

staffStampCardRouter.get(
  '/stamp-card',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    res.set('cache-control', 'private, no-store').json(await staffStampCard());
  }),
);

const settingsSchema = z.object({
  startsOn: z
    .string()
    .refine((v) => stampDayStart(v) !== null, '開始日期格式不正確')
    .nullable(),
});

staffStampCardRouter.put(
  '/stamp-card/settings',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const { startsOn } = parse(settingsSchema, req.body);
    await setStampCardStart(staff.id, startsOn);
    res.json(await staffStampCard());
  }),
);

staffStampCardRouter.post(
  '/stamp-card/tiers',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    await createStampTier(staff.id, parse(tierSchema, req.body));
    res.status(201).json(await staffStampCard());
  }),
);

staffStampCardRouter.patch(
  '/stamp-card/tiers/:id',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const body = parse(tierSchema.partial().extend({ disabled: z.boolean().optional() }), req.body);
    // partial() 會把沒送的欄位補上預設值；只保留真的有送的欄位
    const input = Object.fromEntries(Object.entries(body).filter(([key]) => key in raw));
    await updateStampTier(staff.id, idParam(req), input);
    res.json(await staffStampCard());
  }),
);

staffStampCardRouter.delete(
  '/stamp-card/tiers/:id',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    await deleteStampTier(staff.id, idParam(req));
    res.json(await staffStampCard());
  }),
);
