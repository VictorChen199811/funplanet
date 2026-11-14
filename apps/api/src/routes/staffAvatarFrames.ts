import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { requireStaff } from '../auth/session.js';
import { env } from '../env.js';
import { badRequest, handle, parse } from '../http.js';
import { deleteAvatarFrame, getAvatarFrame, listAvatarFrames, updateAvatarFrame, createAvatarFrame, avatarFrameRecipients, grantAvatarFrame } from '../services/avatarFrames.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 1 } });
export const staffAvatarFramesRouter = Router();
staffAvatarFramesRouter.use('/avatar-frames', (req, _res, next) => {
  try { requireStaff(req, 'admin'); next(); } catch (error) { next(error); }
});
staffAvatarFramesRouter.get('/avatar-frames', handle(async (_req, res) => { res.json(await listAvatarFrames()); }));
staffAvatarFramesRouter.param('id', (req, _res, next, id: string) => {
  void getAvatarFrame(id).then(() => next(), next);
});
const cleanup = async (paths: (string | null)[]) => {
  await Promise.all(paths.filter((p): p is string => Boolean(p)).map((p) => unlink(path.join(env.uploadDir, p)).catch(() => {})));
};

/** Decode the actual bytes; neither the filename nor the supplied MIME type is trusted. */
export async function validateFrameImage(buffer: Buffer): Promise<string> {
  try {
    const image = sharp(buffer, { animated: true, limitInputPixels: 16_777_216 });
    const metadata = await image.metadata();
    const height = metadata.pageHeight ?? metadata.height;
    if (!metadata.width || metadata.width !== height) throw new Error('square');
    if (!['png', 'webp', 'gif'].includes(metadata.format ?? '') || (metadata.format !== 'gif' && (metadata.pages ?? 1) > 1)) throw new Error('format');
    // Decoding catches truncated or corrupt files that contain a plausible header.
    await image.stats();
    return metadata.format!;
  } catch {
    throw badRequest('頭像框必須是有效的正方形 PNG、WebP 或 GIF');
  }
}
staffAvatarFramesRouter.patch('/avatar-frames/:id', handle(async (req, res) => {
  const body = parse(z.object({ enabled: z.boolean().optional(), name: z.string().trim().min(1).max(40).optional() }).strict().refine((body) => body.enabled !== undefined || body.name !== undefined, '請提供要更新的設定'), req.body);
  const result = await updateAvatarFrame(requireStaff(req, 'admin').id, String(req.params.id), body);
  res.json(result.frame);
}));
async function saveImage(file: Express.Multer.File | undefined, save: (assets: { staticPath: string; animatedPath: string | null }) => Promise<unknown>) {
  if (!file) throw badRequest('請上傳頭像框圖片');
  const format = await validateFrameImage(file.buffer);
  const animated = format === 'gif';
  // Keep the original GIF and generate its first frame for reduced motion and fallback.
  const staticBuffer = animated ? await sharp(file.buffer, { page: 0, pages: 1 }).png().toBuffer() : file.buffer;
  const staticPath = `frame-${randomUUID()}.${animated ? 'png' : format}`;
  const animatedPath = animated ? `frame-${randomUUID()}.gif` : null;
  try {
    await mkdir(env.uploadDir, { recursive: true });
    await writeFile(path.join(env.uploadDir, staticPath), staticBuffer);
    if (animatedPath) await writeFile(path.join(env.uploadDir, animatedPath), file.buffer);
    return await save({ staticPath, animatedPath });
  } catch (error) {
    await cleanup([staticPath, animatedPath]);
    throw error;
  }
}
staffAvatarFramesRouter.post('/avatar-frames', upload.single('image'), handle(async (req, res) => {
  const { name } = parse(z.object({ name: z.string().trim().min(1, '請填寫頭像框名稱').max(40) }).strict(), req.body);
  const frame = await saveImage(req.file, (assets) => createAvatarFrame(requireStaff(req, 'admin').id, name, assets));
  res.status(201).json(frame);
}));
staffAvatarFramesRouter.put('/avatar-frames/:id/assets', upload.single('image'), handle(async (req, res) => {
  const frame = await saveImage(req.file, async (assets) => {
    const result = await updateAvatarFrame(requireStaff(req, 'admin').id, String(req.params.id), assets);
    await cleanup([result.before.staticPath, result.before.animatedPath]);
    return result.frame;
  });
  res.json(frame);
}));
staffAvatarFramesRouter.delete('/avatar-frames/:id/assets', handle(async (req, res) => {
  const result = await updateAvatarFrame(requireStaff(req, 'admin').id, String(req.params.id), { staticPath: null, animatedPath: null });
  await cleanup([result.before.staticPath, result.before.animatedPath]);
  res.json(result.frame);
}));

staffAvatarFramesRouter.get('/avatar-frames/:id/recipients', handle(async (req, res) => {
  res.json(await avatarFrameRecipients(String(req.params.id)));
}));
for (const method of ['put', 'delete'] as const) {
  staffAvatarFramesRouter[method]('/avatar-frames/:id/recipients/:userId', handle(async (req, res) => {
    const userId = parse(z.coerce.number().int().positive(), req.params.userId);
    await grantAvatarFrame(requireStaff(req, 'admin').id, String(req.params.id), userId, method === 'delete');
    res.json(await avatarFrameRecipients(String(req.params.id)));
  }));
}

staffAvatarFramesRouter.delete('/avatar-frames/:id', handle(async (req, res) => {
  const before = await deleteAvatarFrame(requireStaff(req, 'admin').id, String(req.params.id));
  await cleanup([before.staticPath, before.animatedPath]);
  res.json({ ok: true });
}));
