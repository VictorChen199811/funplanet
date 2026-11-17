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
import { deleteCustomTitle, createCustomTitle, customTitleRecipients, getCustomTitle, grantCustomTitle, listCustomTitles, updateCustomTitle } from '../services/customTitles.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 8 } });
const nameSchema = z.string().trim().min(1, '請填寫稱號名稱').max(40, '名稱最多 40 字');
const patchSchema = z.object({ enabled: z.boolean().optional(), name: nameSchema.optional() }).strict();

export const staffCustomTitlesRouter = Router();
staffCustomTitlesRouter.use('/custom-titles', (req, _res, next) => {
  try { requireStaff(req, 'admin'); next(); } catch (error) { next(error); }
});
staffCustomTitlesRouter.get('/custom-titles', handle(async (_req, res) => { res.json(await listCustomTitles()); }));
staffCustomTitlesRouter.param('id', (req, _res, next, id: string) => {
  void getCustomTitle(id).then(() => next(), next);
});

const cleanup = async (paths: (string | null)[]) => {
  await Promise.all(paths.filter((item): item is string => Boolean(item)).map((item) => unlink(path.join(env.uploadDir, item)).catch(() => {})));
};

/** 稱號整張是橫向圖片。解碼實際內容，不信任檔名或宣告的類型。 */
export async function validateTitleImage(buffer: Buffer): Promise<string> {
  try {
    const image = sharp(buffer, { animated: true, limitInputPixels: 16_777_216 });
    const metadata = await image.metadata();
    const height = metadata.pageHeight ?? metadata.height;
    if (!metadata.width || !height || metadata.width < 96 || height < 24 || metadata.width > 2048 || height > 512 || metadata.width <= height) throw new Error('size');
    if (!['png', 'webp', 'gif'].includes(metadata.format ?? '') || (metadata.format !== 'gif' && (metadata.pages ?? 1) > 1)) throw new Error('format');
    await image.stats();
    return metadata.format!;
  } catch {
    throw badRequest('稱號圖片必須是橫向的 PNG、WebP 或 GIF');
  }
}

async function saveImage(file: Express.Multer.File | undefined, crop: unknown, save: (assets: { staticPath: string; animatedPath: string | null }) => Promise<unknown>) {
  if (!file) throw badRequest('請上傳稱號圖片');
  const buffer = await cropTitleImage(file.buffer, crop);
  const format = await validateTitleImage(buffer);
  const animated = format === 'gif';
  const staticBuffer = animated ? await sharp(buffer, { page: 0, pages: 1 }).png().toBuffer() : buffer;
  const staticPath = `title-${randomUUID()}.${animated ? 'png' : format}`;
  const animatedPath = animated ? `title-${randomUUID()}.gif` : null;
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

staffCustomTitlesRouter.post('/custom-titles', upload.single('image'), handle(async (req, res) => {
  const staffId = requireStaff(req, 'admin').id;
  const { name } = parse(z.object({ name: nameSchema.default('自訂稱號') }), req.body);
  const title = await saveImage(req.file, req.body.crop, (assets) => createCustomTitle(staffId, assets, name));
  res.status(201).json(title);
}));

staffCustomTitlesRouter.patch('/custom-titles/:id', handle(async (req, res) => {
  const body = parse(patchSchema, req.body);
  const change = Object.fromEntries(Object.entries(body).filter((entry) => entry[1] !== undefined));
  const result = await updateCustomTitle(requireStaff(req, 'admin').id, String(req.params.id), change);
  res.json(result.title);
}));

staffCustomTitlesRouter.put('/custom-titles/:id/assets', upload.single('image'), handle(async (req, res) => {
  const title = await saveImage(req.file, req.body.crop, async (assets) => {
    const result = await updateCustomTitle(requireStaff(req, 'admin').id, String(req.params.id), assets);
    await cleanup([result.before.staticPath, result.before.animatedPath]);
    return result.title;
  });
  res.json(title);
}));

staffCustomTitlesRouter.get('/custom-titles/:id/recipients', handle(async (req, res) => {
  res.json(await customTitleRecipients(String(req.params.id)));
}));
for (const method of ['put', 'delete'] as const) {
  staffCustomTitlesRouter[method]('/custom-titles/:id/recipients/:userId', handle(async (req, res) => {
    const userId = parse(z.coerce.number().int().positive(), req.params.userId);
    await grantCustomTitle(requireStaff(req, 'admin').id, String(req.params.id), userId, method === 'delete');
    res.json(await customTitleRecipients(String(req.params.id)));
  }));
}

staffCustomTitlesRouter.delete('/custom-titles/:id', handle(async (req, res) => {
  const before = await deleteCustomTitle(requireStaff(req, 'admin').id, String(req.params.id));
  await cleanup([before.staticPath, before.animatedPath]);
  res.json({ ok: true });
}));
