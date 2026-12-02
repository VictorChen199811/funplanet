import { HALL_OF_FAME_CATEGORIES, HALL_OF_FAME_KINDS, type HallOfFamePlacement } from '@funplanet/shared';
import { type NextFunction, type Request, type Response, Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireStaff } from '../auth/session.js';
import { badRequest, handle, idParam, parse } from '../http.js';
import {
  createHallOfFameEntry,
  deleteHallOfFameEntry,
  getStaffHallOfFame,
  hallOfFameBackground,
  hallOfFamePrefill,
  listHallOfFameFrames,
  listStaffHallOfFame,
  removeUploads,
  setHallOfFameBackground,
  setHallOfFamePhoto,
  updateHallOfFameEntry,
  updateHallOfFameFrame,
} from '../services/hallOfFame.js';
import { prepareBackground, prepareFrame, preparePhoto, storeUploads } from '../services/hallOfFameImages.js';

const MAX_MB = 8;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: 1, fields: 0 } });

/** 手機照片常超過全站的 2MB 上限，這裡放寬並給對應的訊息 */
function single(req: Request, res: Response, next: NextFunction) {
  upload.single('image')(req, res, (error: unknown) => {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'LIMIT_FILE_SIZE') {
      next(badRequest(`圖片不可超過 ${MAX_MB}MB`));
      return;
    }
    next(error);
  });
}

function requireFile(req: Request): Buffer {
  if (!req.file) throw badRequest('請選擇圖片');
  return req.file.buffer;
}

const optionalId = z.number().int().positive().nullable();
const placementSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const entrySchema = z.object({
  category: z.enum(HALL_OF_FAME_CATEGORIES),
  kind: z.enum(HALL_OF_FAME_KINDS),
  title: z.string().trim().min(1, '請填寫標題').max(60, '標題最多 60 字'),
  achievedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式應為 YYYY-MM-DD').refine((value) => !Number.isNaN(Date.parse(value)), '日期無效'),
  eventId: optionalId.default(null),
  seasonId: optionalId.default(null),
  frameId: z.string().max(64).nullable().default(null),
  description: z.string().max(500, '說明最多 500 字').default(''),
  published: z.boolean().default(false),
  placings: z.array(z.object({
    placement: placementSchema,
    teamId: optionalId.optional(),
    teamName: z.string().max(40, '隊名最多 40 字').optional(),
    people: z.array(z.object({
      userId: optionalId.optional(),
      name: z.string().max(40, '名字最多 40 字').optional(),
      captain: z.boolean().default(false),
      contributionRank: placementSchema.nullable().default(null),
    }).strict()).max(60, '每個名次最多 60 位選手'),
  }).strict()).max(30, '名次最多 30 列'),
}).strict();

const placementParam = (req: Request) => parse(z.coerce.number().pipe(placementSchema), req.params.placement) as HallOfFamePlacement;

export const staffHallOfFameRouter = Router();
for (const base of ['/hall-of-fame', '/hall-of-fame-frames', '/hall-of-fame-background', '/hall-of-fame-prefill']) {
  staffHallOfFameRouter.use(base, (req, _res, next) => {
    try { requireStaff(req, 'admin'); next(); } catch (error) { next(error); }
  });
}

// ─── 項目 ───

staffHallOfFameRouter.get('/hall-of-fame', handle(async (_req, res) => { res.json(await listStaffHallOfFame()); }));

staffHallOfFameRouter.post('/hall-of-fame', handle(async (req, res) => {
  res.status(201).json(await createHallOfFameEntry(requireStaff(req, 'admin').id, parse(entrySchema, req.body)));
}));

staffHallOfFameRouter.get('/hall-of-fame/:id', handle(async (req, res) => { res.json(await getStaffHallOfFame(idParam(req))); }));

staffHallOfFameRouter.put('/hall-of-fame/:id', handle(async (req, res) => {
  res.json(await updateHallOfFameEntry(requireStaff(req, 'admin').id, idParam(req), parse(entrySchema, req.body)));
}));

staffHallOfFameRouter.delete('/hall-of-fame/:id', handle(async (req, res) => {
  await deleteHallOfFameEntry(requireStaff(req, 'admin').id, idParam(req));
  res.json({ ok: true });
}));

// 主照片與各名次獨照
async function savePhoto(req: Request, res: Response, placement: HallOfFamePlacement | null) {
  const staffId = requireStaff(req, 'admin').id;
  const id = idParam(req);
  const photo = await preparePhoto(requireFile(req));
  const result = await storeUploads([photo], () => setHallOfFamePhoto(staffId, id, placement, photo.name));
  await removeUploads([result.old]);
  res.json(result.entry);
}
async function dropPhoto(req: Request, res: Response, placement: HallOfFamePlacement | null) {
  const result = await setHallOfFamePhoto(requireStaff(req, 'admin').id, idParam(req), placement, null);
  await removeUploads([result.old]);
  res.json(result.entry);
}
staffHallOfFameRouter.put('/hall-of-fame/:id/photo', single, handle((req, res) => savePhoto(req, res, null)));
staffHallOfFameRouter.delete('/hall-of-fame/:id/photo', handle((req, res) => dropPhoto(req, res, null)));
staffHallOfFameRouter.put('/hall-of-fame/:id/placement-photos/:placement', single, handle((req, res) => savePhoto(req, res, placementParam(req))));
staffHallOfFameRouter.delete('/hall-of-fame/:id/placement-photos/:placement', handle((req, res) => dropPhoto(req, res, placementParam(req))));

// ─── 從賽事或賽季帶入前三名 ───

staffHallOfFameRouter.get('/hall-of-fame-prefill', handle(async (req, res) => {
  const q = parse(z.object({
    category: z.enum(HALL_OF_FAME_CATEGORIES),
    eventId: z.coerce.number().int().positive().optional(),
    seasonId: z.coerce.number().int().positive().optional(),
  }), req.query);
  if (q.eventId) res.json(await hallOfFamePrefill(q.category, { eventId: q.eventId }));
  else if (q.seasonId) res.json(await hallOfFamePrefill(q.category, { seasonId: q.seasonId }));
  else throw badRequest('請選擇賽事或賽季');
}));

// ─── 外框 ───

staffHallOfFameRouter.get('/hall-of-fame-frames', handle(async (_req, res) => { res.json(await listHallOfFameFrames()); }));

staffHallOfFameRouter.put('/hall-of-fame-frames/:frameId/assets', single, handle(async (req, res) => {
  const staffId = requireStaff(req, 'admin').id;
  const frame = await prepareFrame(requireFile(req));
  const result = await storeUploads(frame.files, () => updateHallOfFameFrame(staffId, String(req.params.frameId), frame));
  await removeUploads([result.before.staticPath, result.before.animatedPath]);
  res.json(result.frame);
}));

staffHallOfFameRouter.delete('/hall-of-fame-frames/:frameId/assets', handle(async (req, res) => {
  const result = await updateHallOfFameFrame(requireStaff(req, 'admin').id, String(req.params.frameId), null);
  await removeUploads([result.before.staticPath, result.before.animatedPath]);
  res.json(result.frame);
}));

// ─── 背景 ───

staffHallOfFameRouter.get('/hall-of-fame-background', handle(async (_req, res) => { res.json({ url: await hallOfFameBackground() }); }));

staffHallOfFameRouter.put('/hall-of-fame-background', single, handle(async (req, res) => {
  const staffId = requireStaff(req, 'admin').id;
  const image = await prepareBackground(requireFile(req));
  const result = await storeUploads([image], () => setHallOfFameBackground(staffId, image.name));
  await removeUploads([result.before]);
  res.json({ url: result.url });
}));

staffHallOfFameRouter.delete('/hall-of-fame-background', handle(async (req, res) => {
  const result = await setHallOfFameBackground(requireStaff(req, 'admin').id, null);
  await removeUploads([result.before]);
  res.json({ url: null });
}));
