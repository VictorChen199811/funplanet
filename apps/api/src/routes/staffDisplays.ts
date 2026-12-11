import { Router } from 'express';
import { z } from 'zod';
import { requireStaff } from '../auth/session.js';
import { handle, idParam, parse } from '../http.js';
import { createScreen, deleteScreen, listScreens, pinnableEvents, rotateScreen, updateScreen } from '../services/display.js';
import { requireFeatureFor } from '../services/features.js';

export const staffDisplaysRouter = Router();

const nameSchema = z.string().trim().min(1, '請輸入螢幕名稱').max(40, '螢幕名稱最多 40 字');

/* 店內投屏：工作人員以上可以管理；功能關閉時對其他人整個不存在，站長仍可先設定 */
staffDisplaysRouter.use('/displays', handle(async (req, _res, next) => {
  await requireFeatureFor('display', requireStaff(req, 'staff'));
  next();
}));

staffDisplaysRouter.get(
  '/displays',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const [screens, events] = await Promise.all([listScreens(), pinnableEvents()]);
    res.set('cache-control', 'private, no-store').json({ screens, events });
  }),
);

staffDisplaysRouter.post(
  '/displays',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const body = parse(z.object({ name: nameSchema }), req.body);
    res.status(201).json(await createScreen(staff.id, body.name));
  }),
);

staffDisplaysRouter.patch(
  '/displays/:id',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const body = parse(z.object({ name: nameSchema.optional(), pinnedEventId: z.number().int().positive().nullable().optional() }), req.body);
    res.json(await updateScreen(staff.id, idParam(req), body));
  }),
);

staffDisplaysRouter.post(
  '/displays/:id/rotate',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    res.json(await rotateScreen(staff.id, idParam(req)));
  }),
);

staffDisplaysRouter.delete(
  '/displays/:id',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    await deleteScreen(staff.id, idParam(req));
    res.status(204).end();
  }),
);
