import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { requireStaff } from '../auth/session.js';
import { env } from '../env.js';
import { cropTitleImage } from '../services/titleImages.js';
import { badRequest, handle, parse } from '../http.js';
import { deleteRankingBar, createRankingBar, getRankingBar, grantRankingBar, listRankingBars, rankingBarRecipients, updateRankingBar } from '../services/rankingBars.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 2 } });
const nameSchema = z.string().trim().min(1, '請填寫姓名條名稱').max(40, '名稱最多 40 字');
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

/** 排名條是橫向效果圖。解碼實際內容，不信任檔名或宣告的類型。 */
export async function validateRankingBarImage(buffer: Buffer): Promise<string> {
  try {
    const image = sharp(buffer, { animated: true, limitInputPixels: 16_777_216 });
    const metadata = await image.metadata();
    const height = metadata.pageHeight ?? metadata.height;
    if (!metadata.width || !height || metadata.width < 240 || height < 40 || metadata.width > 2400 || height > 480 || metadata.width <= height) throw new Error('size');
    if (!['png', 'webp', 'gif'].includes(metadata.format ?? '') || (metadata.format !== 'gif' && (metadata.pages ?? 1) > 1)) throw new Error('format');
    await image.stats();
    return metadata.format!;
  } catch {
    throw badRequest('排名條必須是橫向的 PNG、WebP 或 GIF');
  }
}

async function saveImage(file: Express.Multer.File | undefined, crop: unknown, save: (assets: { staticPath: string; animatedPath: string | null }) => Promise<unknown>) {
  if (!file) throw badRequest('請上傳排名條圖片');
  const buffer = await cropTitleImage(file.buffer, crop, 'bar');
  const format = await validateRankingBarImage(buffer);
  const animated = format === 'gif';
  const staticBuffer = animated ? await sharp(buffer, { page: 0, pages: 1 }).png().toBuffer() : buffer;
  const staticPath = `bar-${randomUUID()}.${animated ? 'png' : format}`;
  const animatedPath = animated ? `bar-${randomUUID()}.gif` : null;
  try {
    await mkdir(env.uploadDir, { recursive: true });
    await writeFile(path.join(env.uploadDir, staticPath), staticBuffer);
    if (animatedPath) await writeFile(path.join(env.uploadDir, animatedPath), buffer);
    return await save({ staticPath, animatedPath });
  } catch (error) {
    await cleanup([staticPath, animatedPath]);
    throw error;
  }
}

staffRankingBarsRouter.post('/ranking-bars', upload.single('image'), handle(async (req, res) => {
  const staffId = requireStaff(req, 'admin').id;
  const { name } = parse(z.object({ name: nameSchema.default('姓名條') }), req.body);
  const bar = await saveImage(req.file, req.body.crop, (assets) => createRankingBar(staffId, assets, name));
  res.status(201).json(bar);
}));

staffRankingBarsRouter.patch('/ranking-bars/:id', handle(async (req, res) => {
  const body = parse(patchSchema, req.body);
  const result = await updateRankingBar(requireStaff(req, 'admin').id, String(req.params.id), body);
  res.json(result.bar);
}));

staffRankingBarsRouter.put('/ranking-bars/:id/assets', upload.single('image'), handle(async (req, res) => {
  const bar = await saveImage(req.file, req.body.crop, async (assets) => {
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
