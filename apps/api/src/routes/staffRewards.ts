import { listAvatarFrames } from '../services/avatarFrames.js';
import { listCustomTitles } from '../services/customTitles.js';
import { listRankingBars } from '../services/rankingBars.js';
import { mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { MISSION_KINDS, MISSION_REPEATS, BENEFIT_ACTIVITIES, BENEFIT_RANGES, POINT_SOURCES, REDEMPTION_STATUSES, type MissionCodePrint } from '@funplanet/shared';
import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { z } from 'zod';
import { missionCode, randomToken, singleUseMissionCode } from '../auth/crypto.js';
import { requireStaff } from '../auth/session.js';
import { env } from '../env.js';
import { badRequest, handle, idParam, parse } from '../http.js';
import {
  adjustPoints,
  cancelRedemption,
  issueVouchers,
  createMission,
  createMissionCodes,
  createProduct,
  createProductCategory,
  deleteMission,
  deleteProductCategory,
  MAX_CODES_PER_BATCH,
  missionCodeStats,
  fulfillRedemption,
  getMission,
  listStaffMissions,
  listStaffProductCategories,
  listStaffProducts,
  listStaffRedemptions,
  rotateMissionQr,
  staffLedger,
  updateMission,
  unusedMissionCodeIds,
  updateProduct,
  updateProductCategory,
  verifyLedger,
  voidMissionCodes,
} from '../services/rewards.js';
import { grantBenefit, listBenefits, previewBenefit } from '../services/benefits.js';

mkdirSync(env.uploadDir, { recursive: true });

function imageUpload(prefix: string) {
  return multer({
    storage: multer.diskStorage({
      destination: env.uploadDir,
      filename: (_req, file, cb) => {
        const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' }[file.mimetype] ?? '';
        cb(null, `${prefix}-${randomToken(9)}${ext}`);
      },
    }),
    limits: { fileSize: 2 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)) cb(null, true);
      else cb(badRequest('只接受 PNG、JPG 或 WebP 圖片'));
    },
  });
}

const upload = imageUpload('product');
const missionImage = imageUpload('mission');

/** 上傳前先確認權限，沒權限的請求不會寫入檔案 */
function requireRole(minimum: 'staff' | 'admin'): RequestHandler {
  return (req, _res, next) => {
    try {
      requireStaff(req, minimum);
      next();
    } catch (err) {
      next(err);
    }
  };
}

const adminOnly = requireRole('admin');
const staffOnly = requireRole('staff');

export const staffRewardsRouter = Router();

const optionalDate = z
  .string()
  .datetime({ offset: true })
  .nullable()
  .default(null)
  .transform((v) => (v ? new Date(v) : null));

/* ---------- 任務 ---------- */

const missionSchema = z.object({
  kind: z.enum(MISSION_KINDS),
  title: z.string().trim().min(1, '請填寫任務名稱').max(40, '任務名稱最多 40 字'),
  description: z.string().trim().max(300, '說明最多 300 字').default(''),
  points: z.number().int().min(1, '點數至少 1').max(10000, '點數最多 10000'),
  config: z
    .object({
      weeklyCap: z.number().int().min(1, '每週上限至少 1').max(100000).nullable().optional(),
      totalLimit: z.number().int().min(1, '總領取上限至少 1').max(1000000).nullable().optional(),
      repeat: z.enum(MISSION_REPEATS).optional(),
    })
    .default({}),
  startsAt: optionalDate,
  endsAt: optionalDate,
  active: z.boolean().default(true),
  listed: z.boolean().default(true),
});

// 工作人員可以查看任務與出示、列印現有的 QR；新增、修改、產生與作廢 QR 只有管理員可以
staffRewardsRouter.get(
  '/missions',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    res.json(await listStaffMissions());
  }),
);

staffRewardsRouter.post(
  '/missions',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const body = parse(missionSchema, req.body);
    const row = await createMission(staff.id, body);
    res.status(201).json((await listStaffMissions()).find((m) => m.id === row.id));
  }),
);

staffRewardsRouter.patch(
  '/missions/:id',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    const raw = (req.body ?? {}) as Record<string, unknown>;
    // 類型只接受掃描 QR code 改成註冊會員，其他改法由 updateMission 擋下
    const body = parse(missionSchema.partial(), req.body);
    await updateMission(staff.id, id, {
      ...body,
      startsAt: 'startsAt' in raw ? body.startsAt : undefined,
      endsAt: 'endsAt' in raw ? body.endsAt : undefined,
    });
    res.json((await listStaffMissions()).find((m) => m.id === id));
  }),
);

staffRewardsRouter.delete(
  '/missions/:id',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    await deleteMission(staff.id, idParam(req));
    res.status(204).end();
  }),
);

function missionUrl(m: { id: number; qrSecret: string }) {
  return `${env.publicUrl}/shop/claim?c=${encodeURIComponent(missionCode(m.id, m.qrSecret))}`;
}

async function qrMission(id: number) {
  const m = await getMission(id);
  if (m.kind !== 'qr_scan') throw badRequest('只有 QR 任務有 QR code');
  return m;
}

staffRewardsRouter.get(
  '/missions/:id/qr',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const m = await qrMission(idParam(req));
    res.set('cache-control', 'private, no-store').json({ url: missionUrl(m) });
  }),
);

staffRewardsRouter.get(
  '/missions/:id/qr.svg',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const m = await qrMission(idParam(req));
    const svg = await QRCode.toString(missionUrl(m), { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
    res.type('image/svg+xml').set('cache-control', 'private, no-store').send(svg);
  }),
);

staffRewardsRouter.post(
  '/missions/:id/rotate-qr',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const m = await rotateMissionQr(staff.id, idParam(req));
    res.json({ url: missionUrl(m) });
  }),
);

/* 一次性 QR：每張掃一次就失效，同一人可以掃不同張 */

const claimUrl = (code: string) => `${env.publicUrl}/shop/claim?c=${encodeURIComponent(code)}`;

async function printableCodes(missionId: number, ids: number[]): Promise<MissionCodePrint[]> {
  return Promise.all(
    ids.map(async (id) => {
      const url = claimUrl(singleUseMissionCode(missionId, id));
      const svg = await QRCode.toString(url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
      return { id, url, svg };
    }),
  );
}

staffRewardsRouter.get(
  '/missions/:id/codes',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    res.set('cache-control', 'private, no-store').json(await missionCodeStats(idParam(req)));
  }),
);

staffRewardsRouter.post(
  '/missions/:id/codes',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    const body = parse(z.object({ count: z.number().int().min(1, '至少產生 1 張').max(MAX_CODES_PER_BATCH, `一次最多 ${MAX_CODES_PER_BATCH} 張`) }), req.body);
    const ids = await createMissionCodes(staff.id, id, body.count);
    res.status(201).set('cache-control', 'private, no-store').json({ stats: await missionCodeStats(id), codes: await printableCodes(id, ids) });
  }),
);

staffRewardsRouter.get(
  '/missions/:id/codes/print',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const id = idParam(req);
    res.set('cache-control', 'private, no-store').json(await printableCodes(id, await unusedMissionCodeIds(id)));
  }),
);

staffRewardsRouter.post(
  '/missions/:id/codes/void',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    const voided = await voidMissionCodes(staff.id, id);
    res.json({ voided, stats: await missionCodeStats(id) });
  }),
);

staffRewardsRouter.post(
  '/missions/:id/image',
  adminOnly,
  missionImage.single('image'),
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    const file = req.file;
    if (!file) throw badRequest('請選擇圖片');
    const { before } = await updateMission(staff.id, id, { imagePath: file.filename }).catch(async (err) => {
      await unlink(file.path).catch(() => {});
      throw err;
    });
    if (before.imagePath) await unlink(path.join(env.uploadDir, before.imagePath)).catch(() => {});
    res.json((await listStaffMissions()).find((m) => m.id === id));
  }),
);

/* ---------- 商品 ---------- */

staffRewardsRouter.get('/product-decorations', handle(async (req, res) => {
  requireStaff(req, 'staff');
  const [frames, titles, bars] = await Promise.all([listAvatarFrames(), listCustomTitles(), listRankingBars()]);
  res.json({ frames: frames.filter((frame) => frame.kind === 'custom'), titles, bars });
}));

const productSchema = z.object({
  avatarFrameId: z.string().trim().min(1).max(200).nullable().default(null),
  customTitleId: z.string().trim().min(1).max(200).nullable().default(null),
  rankingBarId: z.string().trim().min(1).max(200).nullable().default(null),

  categoryId: z.number().int().positive('請選擇商品分類').nullable().default(null),
  name: z.string().trim().min(1, '請填寫商品名稱').max(40, '商品名稱最多 40 字'),
  description: z.string().trim().max(500, '說明最多 500 字').default(''),
  cost: z.number().int().min(0, '所需點數不能是負數').max(1000000),
  stock: z.number().int().min(0, '庫存不能是負數').max(100000).nullable().default(null),
  perUserLimit: z.number().int().min(1, '每人上限至少 1').max(1000).nullable().default(null),
  active: z.boolean().default(false),
  voucherOnly: z.boolean().default(false),
  sort: z.number().int().min(-1000).max(1000).default(0),
  bundleItems: z
    .array(
      z.object({
        productId: z.number().int().positive('請選擇組合包的商品'),
        quantity: z.number().int().min(1, '數量至少 1').max(99, '數量最多 99'),
      }),
    )
    .max(20, '組合包最多 20 個品項')
    .nullable()
    .default(null),
});

staffRewardsRouter.get(
  '/products',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    res.json(await listStaffProducts(staff));
  }),
);

staffRewardsRouter.post(
  '/products',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const row = await createProduct(staff.id, parse(productSchema, req.body), staff);
    res.status(201).json((await listStaffProducts(staff)).find((p) => p.id === row.id));
  }),
);

staffRewardsRouter.patch(
  '/products/:id',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const id = idParam(req);
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const body = parse(productSchema.partial(), req.body);
    const input = Object.fromEntries(Object.entries(body).filter(([k]) => k in raw));
    await updateProduct(staff.id, id, input, staff);
    res.json((await listStaffProducts(staff)).find((p) => p.id === id));
  }),
);

staffRewardsRouter.post(
  '/products/:id/image',
  staffOnly,
  upload.single('image'),
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const id = idParam(req);
    const file = req.file;
    if (!file) throw badRequest('請選擇圖片');
    const { before } = await updateProduct(staff.id, id, { imagePath: file.filename }, staff).catch(async (err) => {
      await unlink(file.path).catch(() => {});
      throw err;
    });
    if (before.imagePath) await unlink(path.join(env.uploadDir, before.imagePath)).catch(() => {});
    res.json((await listStaffProducts(staff)).find((p) => p.id === id));
  }),
);

/* ---------- 商品分類 ---------- */

const categorySchema = z.object({
  name: z.string().trim().min(1, '請填寫分類名稱').max(20, '分類名稱最多 20 字'),
  sort: z.number().int().min(-1000).max(1000).default(0),
  enabled: z.boolean().default(true),
});

staffRewardsRouter.get(
  '/product-categories',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    res.json(await listStaffProductCategories());
  }),
);

staffRewardsRouter.post(
  '/product-categories',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const row = await createProductCategory(staff.id, parse(categorySchema, req.body));
    res.status(201).json((await listStaffProductCategories()).find((c) => c.id === row.id));
  }),
);

staffRewardsRouter.patch(
  '/product-categories/:id',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const id = idParam(req);
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const body = parse(categorySchema.partial(), req.body);
    const input = Object.fromEntries(Object.entries(body).filter(([k]) => k in raw));
    await updateProductCategory(staff.id, id, input);
    res.json((await listStaffProductCategories()).find((c) => c.id === id));
  }),
);

staffRewardsRouter.delete(
  '/product-categories/:id',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    await deleteProductCategory(staff.id, idParam(req));
    res.status(204).end();
  }),
);

/* ---------- 兌換單 ---------- */

staffRewardsRouter.get(
  '/redemptions',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const q = parse(z.object({ status: z.enum(REDEMPTION_STATUSES).optional() }), req.query);
    res.json(await listStaffRedemptions({ status: q.status }));
  }),
);

staffRewardsRouter.post(
  '/redemptions/fulfill',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const body = parse(z.object({ code: z.string().trim().min(1).max(200) }), req.body);
    res.json(await fulfillRedemption(staff.id, { code: body.code }));
  }),
);

staffRewardsRouter.post(
  '/redemptions/:id/fulfill',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    res.json(await fulfillRedemption(staff.id, { id: idParam(req) }));
  }),
);

staffRewardsRouter.get(
  '/vouchers',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const q = parse(z.object({ status: z.enum(REDEMPTION_STATUSES).optional(), q: z.string().trim().max(40).optional() }), req.query);
    res.json(await listStaffRedemptions({ status: q.status, q: q.q || undefined, issued: true, newestFirst: true, limit: 200 }));
  }),
);

staffRewardsRouter.post(
  '/redemptions/issue',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const body = parse(
      z.object({
        userId: z.number().int().positive(),
        productId: z.number({ required_error: '請選擇商品' }).int().positive(),
        quantity: z.number().int().min(1).max(20).default(1),
        note: z.string().trim().min(1, '請填寫發送原因').max(200),
      }),
      req.body,
    );
    res.status(201).json(await issueVouchers(staff.id, body));
  }),
);

staffRewardsRouter.post(
  '/redemptions/:id/cancel',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const body = parse(z.object({ reason: z.string().trim().min(1, '請填寫取消原因').max(200) }), req.body);
    await cancelRedemption(idParam(req), { staffId: staff.id, reason: body.reason });
    const [row] = await listStaffRedemptions({ id: idParam(req) });
    res.json(row);
  }),
);

/* ---------- 點數稽核 ---------- */

staffRewardsRouter.get(
  '/points/ledger',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const q = parse(
      z.object({
        q: z.string().trim().max(40).optional(),
        userId: z.coerce.number().int().positive().optional(),
        source: z.enum(POINT_SOURCES).optional(),
        missionId: z.coerce.number().int().positive().optional(),
        from: z.string().datetime({ offset: true }).optional(),
        to: z.string().datetime({ offset: true }).optional(),
        page: z.coerce.number().int().positive().default(1),
      }),
      req.query,
    );
    res.json(
      await staffLedger({
        ...q,
        q: q.q || undefined,
        from: q.from ? new Date(q.from) : undefined,
        to: q.to ? new Date(q.to) : undefined,
      }),
    );
  }),
);

staffRewardsRouter.post(
  '/points/verify',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    res.json(await verifyLedger());
  }),
);

/* ---------- 福利：一次發點數或裝飾給一群會員（只有管理員） ---------- */

const benefitFilterSchema = z.object({
  range: z.enum(BENEFIT_RANGES),
  date: z.string().nullable().default(null),
  activities: z.array(z.enum(BENEFIT_ACTIVITIES)).default([]),
});

const benefitDecorationSchema = z
  .object({ kind: z.enum(['avatarFrame', 'customTitle', 'rankingBar']), id: z.string().trim().min(1).max(200) })
  .nullable()
  .default(null);

staffRewardsRouter.post(
  '/benefits/preview',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const body = parse(z.object({ filter: benefitFilterSchema, decoration: benefitDecorationSchema }), req.body);
    res.json(await previewBenefit(body.filter, body.decoration));
  }),
);

staffRewardsRouter.get(
  '/benefits',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    res.json(await listBenefits());
  }),
);

staffRewardsRouter.post(
  '/benefits',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const body = parse(
      z.object({
        filter: benefitFilterSchema,
        points: z.number().int().min(0, '點數不能是負數').max(10000, '點數最多 10000').default(0),
        decoration: benefitDecorationSchema,
        reason: z.string().trim().min(1, '請填寫發放原因').max(100, '原因最多 100 字'),
      }),
      req.body,
    );
    res.status(201).json(await grantBenefit({ staffId: staff.id, ...body }));
  }),
);

staffRewardsRouter.post(
  '/points/adjust',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const body = parse(
      z.object({
        userId: z.number().int().positive(),
        delta: z
          .number()
          .int()
          .min(-100000)
          .max(100000)
          .refine((v) => v !== 0, '增減不能是 0'),
        reason: z.string().trim().min(1, '請填寫調整原因').max(200),
      }),
      req.body,
    );
    const done = await adjustPoints({ staffId: staff.id, ...body });
    res.status(201).json({ balance: done.balance });
  }),
);
