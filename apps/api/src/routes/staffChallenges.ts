import { mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { CHALLENGE_FEE_MAX, CHALLENGE_ROLES, CHALLENGE_TITLE_MAX } from '@funplanet/shared';
import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { randomToken } from '../auth/crypto.js';
import { requireStaff } from '../auth/session.js';
import { env } from '../env.js';
import { badRequest, handle, idParam, parse } from '../http.js';
import {
  assertCanRecord,
  createChallenge,
  createMilestone,
  deleteAttempt,
  deleteChallenge,
  deleteMilestone,
  listStaffChallenges,
  reorderChallenges,
  recentAttempts,
  recordAttempt,
  setKeepers,
  staffChallenge,
  staffChallengePlayer,
  updateChallenge,
  updateMilestone,
} from '../services/challenges.js';

mkdirSync(env.uploadDir, { recursive: true });

const challengeImage = multer({
  storage: multer.diskStorage({
    destination: env.uploadDir,
    filename: (_req, file, cb) => {
      const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' }[file.mimetype] ?? '';
      cb(null, `challenge-${randomToken(9)}${ext}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)) cb(null, true);
    else cb(badRequest('只接受 PNG、JPG 或 WebP 圖片'));
  },
});

/** 上傳前先確認權限，沒權限的請求不會寫入檔案 */
const adminOnly: RequestHandler = (req, _res, next) => {
  try {
    requireStaff(req, 'admin');
    next();
  } catch (err) {
    next(err);
  }
};

export const staffChallengesRouter = Router();

const optionalDate = z
  .string()
  .datetime({ offset: true })
  .nullable()
  .default(null)
  .transform((v) => (v ? new Date(v) : null));

const challengeSchema = z.object({
  role: z.enum(CHALLENGE_ROLES),
  name: z.string().trim().min(1, '請填寫名稱').max(20, '名稱最多 20 字'),
  description: z.string().trim().max(300, '說明最多 300 字').default(''),
  startsAt: optionalDate,
  endsAt: optionalDate,
  active: z.boolean().default(true),
  showOnPlayer: z.boolean().default(true),
  entryFee: z.number().int('報名費必須是整數').min(0, '報名費不能是負數').max(CHALLENGE_FEE_MAX, `報名費最多 ${CHALLENGE_FEE_MAX} 元`).default(0),
});

const milestoneSchema = z.object({
  wins: z.number().int().min(1, '勝場門檻至少 1').max(10000, '勝場門檻最多 10000'),
  points: z.number().int().min(0, '點數不能是負數').max(10000, '點數最多 10000').default(0),
  decoration: z
    .object({ kind: z.enum(['avatarFrame', 'customTitle', 'rankingBar']), id: z.string().trim().min(1).max(200) })
    .nullable()
    .default(null),
  productId: z.number().int().positive().nullable().default(null),
  titleName: z.string().trim().max(CHALLENGE_TITLE_MAX, `成就稱號最多 ${CHALLENGE_TITLE_MAX} 字`).nullable().default(null),
});

/* ---------- 挑戰設定：只有管理員 ---------- */

// 登記勝負時也要讀挑戰清單：工作人員以上看全部，裁判與館主帳號只看自己負責的
staffChallengesRouter.get(
  '/challenges',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'keeper');
    res.json(await listStaffChallenges(staff));
  }),
);

/** 指定館主帳號：整份名單一次換掉 */
staffChallengesRouter.put(
  '/challenges/:id/keepers',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    const body = parse(z.object({ staffIds: z.array(z.number().int().positive()).max(20, '館主帳號最多 20 個') }), req.body);
    await setKeepers(staff.id, id, body.staffIds);
    res.json(await staffChallenge(id));
  }),
);

/** 調整選手端列表的順序：送出全部挑戰的 id，照陣列順序排 */
staffChallengesRouter.put(
  '/challenges/order',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const body = parse(z.object({ ids: z.array(z.number().int().positive()).max(500) }), req.body);
    await reorderChallenges(staff.id, body.ids);
    res.json(await listStaffChallenges(staff));
  }),
);

staffChallengesRouter.post(
  '/challenges',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const row = await createChallenge(staff.id, parse(challengeSchema, req.body));
    res.status(201).json(await staffChallenge(row.id));
  }),
);

staffChallengesRouter.patch(
  '/challenges/:id',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const body = parse(challengeSchema.partial(), req.body);
    await updateChallenge(staff.id, id, {
      ...body,
      startsAt: 'startsAt' in raw ? body.startsAt : undefined,
      endsAt: 'endsAt' in raw ? body.endsAt : undefined,
      // partial() 會補上預設值 0；沒送就不動，免得只改別的欄位時把報名費清掉
      entryFee: 'entryFee' in raw ? body.entryFee : undefined,
    });
    res.json(await staffChallenge(id));
  }),
);

staffChallengesRouter.delete(
  '/challenges/:id',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    await deleteChallenge(staff.id, idParam(req));
    res.status(204).end();
  }),
);

staffChallengesRouter.post(
  '/challenges/:id/image',
  adminOnly,
  challengeImage.single('image'),
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    const file = req.file;
    if (!file) throw badRequest('請選擇圖片');
    const { before } = await updateChallenge(staff.id, id, { imagePath: file.filename }).catch(async (err) => {
      await unlink(file.path).catch(() => {});
      throw err;
    });
    if (before.imagePath) await unlink(path.join(env.uploadDir, before.imagePath)).catch(() => {});
    res.json(await staffChallenge(id));
  }),
);

staffChallengesRouter.delete(
  '/challenges/:id/image',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    const { before } = await updateChallenge(staff.id, id, { imagePath: null });
    if (before.imagePath) await unlink(path.join(env.uploadDir, before.imagePath)).catch(() => {});
    res.json(await staffChallenge(id));
  }),
);

staffChallengesRouter.post(
  '/challenges/:id/milestones',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    await createMilestone(staff.id, id, parse(milestoneSchema, req.body));
    res.status(201).json(await staffChallenge(id));
  }),
);

staffChallengesRouter.patch(
  '/challenges/:id/milestones/:milestoneId',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const body = parse(milestoneSchema.partial().extend({ disabled: z.boolean().optional() }), req.body);
    // partial() 會把沒送的欄位補上預設值；只保留真的有送的欄位
    const input = Object.fromEntries(Object.entries(body).filter(([key]) => key in raw));
    await updateMilestone(staff.id, id, idParam(req, 'milestoneId'), input);
    res.json(await staffChallenge(id));
  }),
);

staffChallengesRouter.delete(
  '/challenges/:id/milestones/:milestoneId',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    await deleteMilestone(staff.id, id, idParam(req, 'milestoneId'));
    res.json(await staffChallenge(id));
  }),
);

/* ---------- 登記勝負：工作人員以上，或被指定負責這個挑戰的帳號 ---------- */

staffChallengesRouter.get(
  '/challenges/:id/attempts',
  handle(async (req, res) => {
    await assertCanRecord(requireStaff(req, 'keeper'), idParam(req));
    res.set('cache-control', 'private, no-store').json(await recentAttempts(idParam(req)));
  }),
);

staffChallengesRouter.get(
  '/challenges/:id/players/:userId',
  handle(async (req, res) => {
    await assertCanRecord(requireStaff(req, 'keeper'), idParam(req));
    res.set('cache-control', 'private, no-store').json(await staffChallengePlayer(idParam(req), idParam(req, 'userId')));
  }),
);

staffChallengesRouter.post(
  '/challenges/:id/attempts',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'keeper');
    await assertCanRecord(staff, idParam(req));
    const body = parse(
      z.object({ userId: z.number().int().positive(), won: z.boolean(), note: z.string().trim().max(100, '備註最多 100 字').default('') }),
      req.body,
    );
    res.status(201).json(await recordAttempt(staff.id, { challengeId: idParam(req), ...body }));
  }),
);

staffChallengesRouter.delete(
  '/challenge-attempts/:id',
  handle(async (req, res) => {
    // 館主只能刪除自己剛登記的紀錄，細節在 deleteAttempt 裡檢查
    const staff = requireStaff(req, 'keeper');
    res.json(await deleteAttempt(staff, idParam(req)));
  }),
);
