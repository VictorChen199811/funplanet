import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import sharp, { type Metadata } from 'sharp';
import { z } from 'zod';
import { requireStaff } from '../auth/session.js';
import { env } from '../env.js';
import { badRequest, handle, parse } from '../http.js';
import { listTeamRankingBars, updateTeamRankingBar } from '../services/teamRankingBars.js';
import { deleteRankingBar, createRankingBar, getRankingBar, grantRankingBar, listRankingBars, rankingBarRecipients, updateRankingBar } from '../services/rankingBars.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 1 } });
const nameSchema = z.string().trim().min(1, '請填寫背景版名稱').max(40, '名稱最多 40 字');
const patchSchema = z.object({ enabled: z.boolean().optional(), name: nameSchema.optional() }).strict();

export const staffRankingBarsRouter = Router();
staffRankingBarsRouter.use('/ranking-bars', (req, _res, next) => {
  try { requireStaff(req, 'admin'); next(); } catch (error) { next(error); }
});
staffRankingBarsRouter.get('/ranking-bars', handle(async (_req, res) => { res.json(await listRankingBars()); }));
staffRankingBarsRouter.param('id', (req, _res, next, id: string) => {
  void getRankingBar(id).then(() => next(), next);
});

const cleanup = async (paths: (string | null)[]) => {
  await Promise.all(paths.filter((item): item is string => Boolean(item)).map((item) => unlink(path.join(env.uploadDir, item)).catch(() => {})));
};

const MAX_WIDTH = 2400;
const MAX_HEIGHT = 480;
const MIN_WIDTH = 240;
const MIN_HEIGHT = 40;
const FORMATS = ['png', 'jpeg', 'webp', 'gif'];

export interface RankingBarImage { staticBuffer: Buffer; staticExt: string; animatedBuffer: Buffer | null }

/**
 * 背景版是橫向效果圖。解碼實際內容，不信任檔名或宣告的類型。
 * 超過 2400×480 的圖會等比例縮小；JPG 會轉成 WebP 存檔；GIF 縮小後仍保留動畫。
 * 檔案大小已由上傳限制在 2MB 內，因此不再限制像素總數：多影格 GIF 會把所有影格的像素加總，
 * 用像素上限會把 2MB 內的正常動圖誤判成無法讀取。
 */
export async function prepareRankingBarImage(buffer: Buffer): Promise<RankingBarImage> {
  const options = { animated: true, limitInputPixels: false } as const;
  let metadata: Metadata;
  try {
    metadata = await sharp(buffer, options).metadata();
  } catch {
    throw badRequest('無法讀取圖片，請上傳 PNG、JPG、WebP 或 GIF');
  }
  const format = metadata.format ?? '';
  if (!FORMATS.includes(format)) throw badRequest('背景版只支援 PNG、JPG、WebP 或 GIF');
  const animated = format === 'gif';
  if (!animated && (metadata.pages ?? 1) > 1) throw badRequest('動態背景版請使用 GIF');
  // 手機照片常帶 EXIF 旋轉資訊，以轉正後的尺寸判斷
  const width = animated ? metadata.width : metadata.autoOrient.width;
  const height = animated ? (metadata.pageHeight ?? metadata.height) : metadata.autoOrient.height;
  if (!width || !height) throw badRequest('無法讀取圖片尺寸');
  if (width <= height) throw badRequest(`背景版必須是橫向圖片，寬度要大於高度（目前 ${width}×${height}）`);
  const scale = Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / height);
  const outWidth = Math.round(width * scale);
  const outHeight = Math.round(height * scale);
  if (outWidth < MIN_WIDTH || outHeight < MIN_HEIGHT) {
    throw badRequest(scale < 1
      ? `圖片太細長，縮到 ${MAX_WIDTH}×${MAX_HEIGHT} 內後只剩 ${outWidth}×${outHeight}，至少需要寬 ${MIN_WIDTH}、高 ${MIN_HEIGHT}`
      : `圖片至少需要寬 ${MIN_WIDTH}、高 ${MIN_HEIGHT} 像素（目前 ${width}×${height}）`);
  }
  const resize = scale < 1;
  try {
    if (animated) {
      const animatedBuffer = resize ? await sharp(buffer, options).resize(outWidth, outHeight).gif().toBuffer() : buffer;
      const staticBuffer = await sharp(animatedBuffer, { page: 0, pages: 1 }).png().toBuffer();
      return { staticBuffer, staticExt: 'png', animatedBuffer };
    }
    const image = sharp(buffer, { limitInputPixels: false, autoOrient: true });
    if (resize) image.resize(outWidth, outHeight);
    if (format === 'jpeg') return { staticBuffer: await image.webp({ quality: 90 }).toBuffer(), staticExt: 'webp', animatedBuffer: null };
    if (!resize && metadata.autoOrient.width === metadata.width && metadata.autoOrient.height === metadata.height) {
      await image.stats();
      return { staticBuffer: buffer, staticExt: format, animatedBuffer: null };
    }
    const staticBuffer = format === 'png' ? await image.png().toBuffer() : await image.webp({ quality: 90 }).toBuffer();
    return { staticBuffer, staticExt: format, animatedBuffer: null };
  } catch {
    throw badRequest('圖片內容損毀，無法處理');
  }
}

async function saveImage(file: Express.Multer.File | undefined, save: (assets: { staticPath: string; animatedPath: string | null }) => Promise<unknown>) {
  if (!file) throw badRequest('請上傳背景版圖片');
  const { staticBuffer, staticExt, animatedBuffer } = await prepareRankingBarImage(file.buffer);
  const staticPath = `bar-${randomUUID()}.${staticExt}`;
  const animatedPath = animatedBuffer ? `bar-${randomUUID()}.gif` : null;
  try {
    await mkdir(env.uploadDir, { recursive: true });
    await writeFile(path.join(env.uploadDir, staticPath), staticBuffer);
    if (animatedPath && animatedBuffer) await writeFile(path.join(env.uploadDir, animatedPath), animatedBuffer);
    return await save({ staticPath, animatedPath });
  } catch (error) {
    await cleanup([staticPath, animatedPath]);
    throw error;
  }
}

staffRankingBarsRouter.post('/ranking-bars', upload.single('image'), handle(async (req, res) => {
  const staffId = requireStaff(req, 'admin').id;
  const { name } = parse(z.object({ name: nameSchema.default('背景版') }), req.body);
  const bar = await saveImage(req.file, (assets) => createRankingBar(staffId, assets, name));
  res.status(201).json(bar);
}));

staffRankingBarsRouter.patch('/ranking-bars/:id', handle(async (req, res) => {
  const body = parse(patchSchema, req.body);
  const result = await updateRankingBar(requireStaff(req, 'admin').id, String(req.params.id), body);
  res.json(result.bar);
}));

staffRankingBarsRouter.put('/ranking-bars/:id/assets', upload.single('image'), handle(async (req, res) => {
  const bar = await saveImage(req.file, async (assets) => {
    const result = await updateRankingBar(requireStaff(req, 'admin').id, String(req.params.id), assets);
    await cleanup([result.before.staticPath, result.before.animatedPath]);
    return result.bar;
  });
  res.json(bar);
}));

staffRankingBarsRouter.get('/ranking-bars/:id/recipients', handle(async (req, res) => {
  res.json(await rankingBarRecipients(String(req.params.id)));
}));
for (const method of ['put', 'delete'] as const) {
  staffRankingBarsRouter[method]('/ranking-bars/:id/recipients/:userId', handle(async (req, res) => {
    const userId = parse(z.coerce.number().int().positive(), req.params.userId);
    await grantRankingBar(requireStaff(req, 'admin').id, String(req.params.id), userId, method === 'delete');
    res.json(await rankingBarRecipients(String(req.params.id)));
  }));
}

staffRankingBarsRouter.delete('/ranking-bars/:id', handle(async (req, res) => {
  const before = await deleteRankingBar(requireStaff(req, 'admin').id, String(req.params.id));
  await cleanup([before.staticPath, before.animatedPath]);
  res.json({ ok: true });
}));

// 戰隊排行前三名的背景版：可更換圖片、還原內建圖片或停用
const teamBase = '/team-ranking-bars';
const rankSchema = z.coerce.number().int().min(1).max(3).transform((rank) => rank as 1 | 2 | 3);
staffRankingBarsRouter.use(teamBase, (req, _res, next) => {
  try { requireStaff(req, 'admin'); next(); } catch (error) { next(error); }
});
staffRankingBarsRouter.get(teamBase, handle(async (_req, res) => { res.json(await listTeamRankingBars()); }));

staffRankingBarsRouter.patch(`${teamBase}/:rank`, handle(async (req, res) => {
  const rank = parse(rankSchema, req.params.rank);
  const body = parse(z.object({ enabled: z.boolean() }).strict(), req.body);
  const result = await updateTeamRankingBar(requireStaff(req, 'admin').id, rank, body);
  res.json(result.bar);
}));

staffRankingBarsRouter.put(`${teamBase}/:rank/assets`, upload.single('image'), handle(async (req, res) => {
  const rank = parse(rankSchema, req.params.rank);
  const bar = await saveImage(req.file, async (assets) => {
    const result = await updateTeamRankingBar(requireStaff(req, 'admin').id, rank, assets);
    await cleanup([result.before.staticPath, result.before.animatedPath]);
    return result.bar;
  });
  res.json(bar);
}));

staffRankingBarsRouter.delete(`${teamBase}/:rank/assets`, handle(async (req, res) => {
  const rank = parse(rankSchema, req.params.rank);
  const result = await updateTeamRankingBar(requireStaff(req, 'admin').id, rank, { staticPath: null, animatedPath: null });
  await cleanup([result.before.staticPath, result.before.animatedPath]);
  res.json(result.bar);
}));
