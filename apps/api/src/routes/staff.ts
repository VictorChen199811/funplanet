import { clientIp } from '../clientIp.js';
import { mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { normalizePointsRule } from '@funplanet/domain';
import { isTeamFormat, AUDIT_CATEGORIES, EVENT_FORMATS, FINISH_TYPES, MAX_TEAM_SIZE, MIN_TEAM_SIZE, TEAM_NAME_MAX, GAME_FORMATS, GAME_LABELS, GAMES, FORMAT_LABELS, RANKING_SLOT_KEYS, MANUAL_BOARDS, ICHIBAN_AFRICA_METRICS, ICHIBAN_EURO_METRICS, ICHIBAN_WHALE_METRICS, allowsBuyBack, type EventFormat, type RankingBanners, type Game, STAFF_ROLES, STATE_LABELS, isOwnerAccount, OWNER_USERNAME, type StaffMe, DASHBOARD_PERIODS, canViewDashboard, isFullStaff } from '@funplanet/shared';
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { Router, type Request } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { hashPassword, initialPassword, randomToken, safeEqual, verifyCheckInCode, verifyPassword } from '../auth/crypto.js';
import { authorizationUrl, exchangeCode, staffRedirectUri } from '../auth/google.js';
import { canBeViewed, clearStaffViewCookie, clearViewCookie, endSession, endStaffSessions, endStaffViews, endViews, requireCheckIn, requireOwner, requireStaff, startSession, startStaffView, startView, type StaffUser } from '../auth/session.js';
import { db } from '../db/client.js';
import { entries, events, matches, oauthAccounts, seasons, siteNotice, staffAccounts, teamJoinRequests, teams, users, venues } from '../db/schema.js';
import { env, googleEnabled } from '../env.js';
import { getHeatDetail, releaseHeat, reopenHeat, submitHeat, takeHeat } from '../services/heats.js';
import { adjustSeasonPoints, adjustTeamPoints, playerSeasonLedger, seasonPointAudit, teamSeasonLedger } from '../services/points.js';
import { adjustBoardPoints, boardLedger, deleteBoardAdjustment, recentBoardAdjustments, updateBoardAdjustment } from '../services/staffBoards.js';
import { ichibanLedger, recentIchibanDraws, deleteIchibanDraw, recordIchibanDraw, seasonIchibanSettings, updateIchibanDraw, updateIchibanSettings } from '../services/ichiban.js';
import { auditReport, auditReportCsv, auditStaff, writeAudit } from '../services/audit.js';
import { badRequest, conflict, forbidden, handle, HttpError, idParam, notFound, parse, unauthorized } from '../http.js';
import { listVenues, readSiteNotice, siteVenue, toSeason, toStaffNotice } from '../services/config.js';
import { moveToTeam } from '../services/members.js';
import { clearRequest, setViceCaptain } from '../services/teamMembership.js';
import {
  applyPromotions,
  cancelEntry,
  checkInByEntry,
  checkInByUser,
  checkInSquad,
  undoSquadCheckIn,
  setReserved,
  staffAddEntry,
  undoCheckIn,
  updateCapacity,
  assertSeatsFit,
} from '../services/entries.js';
import { assertEventDecoration } from '../services/eventDecorations.js';
import { dashboard } from '../services/dashboard.js';
import { keeperChallengeIds } from '../services/challenges.js';
import { getFinalPair, setFinalPair } from '../services/finalPair.js';
import { refundAllPodium, setEventBetting, staffEventBets } from '../services/bets.js';
import { requireFeatureFor } from '../services/features.js';
import { addEventPhotos, deleteEventPhoto, eventEntries, eventSeats, getEventRow, getStaffEventDetail, listEvents, lockEvent } from '../services/events.js';
import {
  addLateEntry,
  replaceEntry,
  replacementStatus,
  addScore,
  canFinish,
  cancelMatch,
  completeMatch,
  deleteScore,
  finishEvent,
  getBoard,
  getMatchDetail,
  lateEntryStatus,
  releaseMatch,
  reopenCheckIn,
  reopenMatch,
  setWinner,
  startEvent,
  takeMatch,
} from '../services/matches.js';
import { createNotifications, sendPush } from '../services/notify.js';
import { setEventCover } from '../services/uploadImages.js';
import { clearDraws, createDraw, listStaffDraws, MAX_DRAW_COUNT } from '../services/draws.js';
import { assignSquad, createSquad, deleteSquad, renameSquad, staffRebuySquad } from '../services/squads.js';

mkdirSync(env.uploadDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: env.uploadDir,
    filename: (_req, file, cb) => {
      const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' }[file.mimetype] ?? '';
      const prefix = ['poster', 'cover', 'ranking', 'notice'].includes(file.fieldname) ? file.fieldname : 'event';
      cb(null, `${prefix}-${randomToken(9)}${ext}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024, files: 12 },
  fileFilter: (_req, file, cb) => {
    if (['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)) cb(null, true);
    else cb(badRequest('只接受 PNG、JPG 或 WebP 圖片'));
  },
});

export const staffRouter = Router();

/** 以其他身分檢視時仍可以結束檢視、登出或重新登入，其餘寫入都擋下 */
const STAFF_VIEW_ALLOWED = /^\/(staff-view\/end|auth\/logout|auth\/login)\/?$/i;

/**
 * 站長以其他工作人員身分檢視後台時一律唯讀：只放行讀取，其餘方法在進到任何後台路由（含上傳）之前就擋下，
 * 之後新增的路由也自動受保護。掛在所有後台路由的最前面。
 */
export const staffViewGuard = Router();
staffViewGuard.use((req, res, next) => {
  const reading = req.method === 'GET' || req.method === 'HEAD';
  if (reading || STAFF_VIEW_ALLOWED.test(req.path)) {
    if (req.staffView) res.set('cache-control', 'private, no-store');
    next();
    return;
  }
  if (req.staffView) throw forbidden(`目前是以「${req.staffView.target.displayName}」的身分唯讀檢視後台，不能變更任何資料`);
  if (req.staffViewEnded) {
    // 檢視中的頁面還開著：第一次寫入先擋下，避免以站長本人的身分誤送出
    clearStaffViewCookie(res);
    throw forbidden('以其他身分檢視後台已結束，請重新整理頁面');
  }
  next();
});

const staffMe = (s: StaffUser, keepers: number[], req?: Request): StaffMe => ({
  id: s.id,
  username: s.username,
  displayName: s.displayName,
  role: s.role,
  canCheckIn: s.canCheckIn,
  mustChangePassword: s.mustChangePassword,
  googleEmail: s.googleSub ? s.googleEmail : null,
  hasPassword: s.passwordSet,
  keeperChallengeIds: keepers,
  ...(req?.staffView ? { viewAs: { ownerName: req.staffView.owner.displayName, expiresAt: req.staffView.expiresAt.toISOString() } } : {}),
});

const toStaffMe = async (s: StaffUser, req?: Request): Promise<StaffMe> => staffMe(s, await keeperChallengeIds(s.id), req);

const TAIPEI_OFFSET = '+08:00';

function dayRange(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw badRequest('日期格式應為 YYYY-MM-DD');
  const from = new Date(`${date}T00:00:00${TAIPEI_OFFSET}`);
  return { from, to: new Date(from.getTime() + 24 * 60 * 60 * 1000) };
}

function taipeiDate(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(d);
}

/* ---------- 登入 ---------- */

const loginFailures = new Map<string, { count: number; until: number }>();
const MAX_FAILURES = 8;
const LOCKOUT_MS = 15 * 60 * 1000;

function failureKey(req: Request, username: string) {
  return `${clientIp(req)}:${username.toLowerCase()}`;
}

staffRouter.post(
  '/auth/login',
  handle(async (req, res) => {
    const body = parse(z.object({ username: z.string().trim().min(1).max(40), password: z.string().min(1).max(200) }), req.body);
    const key = failureKey(req, body.username);
    const record = loginFailures.get(key);
    if (record && record.count >= MAX_FAILURES && record.until > Date.now()) {
      throw new HttpError(429, '登入失敗次數過多，請 15 分鐘後再試');
    }
    const [account] = await db.select().from(staffAccounts).where(eq(staffAccounts.username, body.username));
    const ok = account?.active && account.passwordSet ? await verifyPassword(body.password, account.passwordHash) : false;
    if (!ok || !account) {
      const next = { count: (record && record.until > Date.now() ? record.count : 0) + 1, until: Date.now() + LOCKOUT_MS };
      loginFailures.set(key, next);
      throw unauthorized('帳號或密碼錯誤');
    }
    loginFailures.delete(key);
    clearStaffViewCookie(res);
    await startSession(res, 'staff', account.id);
    res.json(await toStaffMe(account));
  }),
);

staffRouter.post(
  '/auth/logout',
  handle(async (req, res) => {
    const self = req.staffView?.owner ?? req.staff;
    if (self) {
      await endViews(self.id);
      await endStaffViews(self.id);
    }
    clearViewCookie(res);
    clearStaffViewCookie(res);
    await endSession(req, res, 'staff');
    res.json({ ok: true });
  }),
);

staffRouter.get(
  '/me',
  handle(async (req, res) => {
    if (!req.staff) throw unauthorized('請先登入工作人員帳號');
    res.json(await toStaffMe(req.staff, req));
  }),
);

staffRouter.post(
  '/auth/password',
  handle(async (req, res) => {
    const staff = req.staff;
    if (!staff) throw unauthorized('請先登入工作人員帳號');
    const body = parse(
      z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8, '新密碼至少 8 個字元').max(200) }),
      req.body,
    );
    if (!staff.passwordSet) throw badRequest('這個帳號只用 Google 登入，沒有密碼。需要密碼請找管理員重設');
    if (!(await verifyPassword(body.currentPassword, staff.passwordHash))) throw badRequest('目前密碼不正確');
    if (body.currentPassword === body.newPassword) throw badRequest('新密碼不可與目前密碼相同');
    const [updated] = await db
      .update(staffAccounts)
      .set({ passwordHash: await hashPassword(body.newPassword), mustChangePassword: false })
      .where(eq(staffAccounts.id, staff.id))
      .returning();
    await endStaffSessions(staff.id);
    await startSession(res, 'staff', staff.id);
    res.json(await toStaffMe(updated!));
  }),
);

/* ---------- Google 登入與綁定 ---------- */

const STAFF_OAUTH_COOKIE = 'fp_staff_oauth';
type GoogleMode = 'login' | 'link';

/** 回呼結果帶在網址上給前端顯示；登入失敗回登入頁，綁定結果回個人頁 */
const googleResult = (mode: GoogleMode, result: string) => (mode === 'link' ? `/admin/me?google=${result}` : `/admin?google=${result}`);

/** mode=login 用 Google 登入後台；mode=link 把目前登入的帳號綁定 Google */
staffRouter.get(
  '/auth/google',
  handle(async (req, res) => {
    const mode: GoogleMode = req.query.mode === 'link' ? 'link' : 'login';
    if (!googleEnabled()) {
      res.redirect(googleResult(mode, 'disabled'));
      return;
    }
    // 這是整頁跳轉，失敗時導回頁面顯示訊息，不回 JSON 錯誤
    if (mode === 'link' && (!req.staff || req.staffView || req.staff.mustChangePassword)) {
      res.redirect(googleResult(mode, 'failed'));
      return;
    }
    const state = randomToken(16);
    res.cookie(STAFF_OAUTH_COOKIE, `${mode}:${state}`, { httpOnly: true, sameSite: 'lax', secure: env.isProduction, maxAge: 10 * 60 * 1000, path: '/' });
    res.redirect(authorizationUrl(state, staffRedirectUri()));
  }),
);

staffRouter.get(
  '/auth/google/callback',
  handle(async (req, res) => {
    const { code, state } = req.query;
    const cookie = req.cookies?.[STAFF_OAUTH_COOKIE];
    res.clearCookie(STAFF_OAUTH_COOKIE, { path: '/' });
    const [cookieMode, expected] = typeof cookie === 'string' ? cookie.split(':') : [];
    const mode: GoogleMode = cookieMode === 'link' ? 'link' : 'login';
    if (typeof code !== 'string' || typeof state !== 'string' || typeof expected !== 'string' || !safeEqual(state, expected)) {
      res.redirect(googleResult(mode, 'failed'));
      return;
    }
    const profile = await exchangeCode(code, staffRedirectUri());

    if (mode === 'link') {
      const staff = req.staff;
      if (!staff || req.staffView || staff.mustChangePassword) {
        res.redirect(googleResult('link', 'failed'));
        return;
      }
      const [owner] = await db.select({ id: staffAccounts.id }).from(staffAccounts).where(eq(staffAccounts.googleSub, profile.sub));
      if (owner && owner.id !== staff.id) {
        res.redirect(googleResult('link', 'taken'));
        return;
      }
      await db.update(staffAccounts).set({ googleSub: profile.sub, googleEmail: profile.email }).where(eq(staffAccounts.id, staff.id));
      res.redirect(googleResult('link', 'linked'));
      return;
    }

    const [account] = await db
      .select()
      .from(staffAccounts)
      .where(and(eq(staffAccounts.googleSub, profile.sub), isNull(staffAccounts.deletedAt)));
    if (!account || !account.active) {
      res.redirect(googleResult('login', 'unlinked'));
      return;
    }
    // 密碼被重設的帳號要先用初始密碼登入、設定新密碼，Google 登入不能跳過這一步
    if (account.mustChangePassword) {
      res.redirect(googleResult('login', 'password'));
      return;
    }
    clearStaffViewCookie(res);
    await startSession(res, 'staff', account.id);
    res.redirect('/admin');
  }),
);

staffRouter.post(
  '/auth/google/unlink',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'keeper');
    if (!staff.passwordSet) throw badRequest('這個帳號只能用 Google 登入，解除綁定後就無法登入。請先請管理員重設密碼');
    const [updated] = await db.update(staffAccounts).set({ googleSub: null, googleEmail: null }).where(eq(staffAccounts.id, staff.id)).returning();
    res.json(await toStaffMe(updated!));
  }),
);

/* ---------- 賽事 ---------- */

const formatOptionsSchema = z.object({
  seeding: z.enum(['registration', 'random']),
  thirdPlaceMatch: z.boolean(),
  swissRounds: z.number().int().min(1).max(12),
  pointsToWin: z.number().int().min(1).max(20),
  placings: z.number().int().min(1, '取前幾名至少為 1').max(64, '取前幾名最多 64').nullable().default(null),
  playoffSize: z.number().int().min(2, '決賽圈至少 2 人').max(64, '決賽圈最多 64 人').nullable().default(null),
  maxEntries: z.number().int().min(1, '每人至少可報名 1 次').max(10, '每人最多報名 10 次').default(1),
  heatSize: z.number().int().min(2, '每組至少 2 人').max(16, '每組最多 16 人').optional(),
  heatAdvance: z.number().int().min(1, '每組至少 1 人晉級').max(15, '每組最多 15 人晉級').optional(),
  teamSize: z.number().int().min(MIN_TEAM_SIZE, `每隊至少 ${MIN_TEAM_SIZE} 人`).max(MAX_TEAM_SIZE, `每隊最多 ${MAX_TEAM_SIZE} 人`).optional(),
  teamIndividualPoints: z.boolean().optional(),
  teamClubPoints: z.boolean().optional(),
});

function assertTeamOptions(format: EventFormat, options: { teamSize?: number }) {
  if (isTeamFormat(format) && options.teamSize === undefined) throw badRequest('請設定每隊人數');
}

function assertHeatOptions(format: EventFormat, options: { heatSize?: number; heatAdvance?: number }) {
  if (format !== 'heats') return;
  if (options.heatSize === undefined || options.heatAdvance === undefined) throw badRequest('請設定每組人數與晉級人數');
  if (options.heatAdvance >= options.heatSize) throw badRequest('每組晉級人數要少於每組人數');
}

const gameQuery = (query: unknown): Game => parse(z.object({ game: z.enum(GAMES).default('beyblade') }), query).game;

function assertGameFormat(game: Game, format: EventFormat) {
  if (!GAME_FORMATS[game].includes(format)) throw badRequest(`${GAME_LABELS[game]}不能使用${FORMAT_LABELS[format]}賽制`);
}

function assertBuyBack(format: EventFormat, options: { maxEntries: number }) {
  if (options.maxEntries > 1 && !allowsBuyBack(format)) throw badRequest('只有單淘汰與團體賽可以開放買命');
}

const optionalDate = z
  .string()
  .datetime({ offset: true })
  .nullable()
  .optional()
  .transform((v) => (v ? new Date(v) : v === null ? null : undefined));

const pointsRuleSchema = z
  .object({
    bands: z
      .array(
        z.object({
          maxParticipants: z.number().int().min(1).max(256).nullable(),
          table: z.array(z.number().int().min(0).max(500)).min(1).max(16),
        }),
      )
      .min(1)
      .max(8),
  })
  .transform((rule) => normalizePointsRule(rule))
  .refine((rule) => {
    const maxes = rule.bands.map((b) => b.maxParticipants);
    const nulls = maxes.filter((m) => m === null).length;
    const finite = maxes.filter((m): m is number => m !== null);
    return nulls <= 1 && new Set(finite).size === finite.length;
  }, '每一檔的人數上限不能重複，最多只能有一檔「以上」');

const eventSchema = z.object({
  pointsRule: pointsRuleSchema.optional(),
  name: z.string().trim().min(1, '請填寫賽事名稱').max(40),
  venueId: z.string().min(1),
  seasonId: z.number().int().positive().nullable(),
  startsAt: z
    .string()
    .datetime({ offset: true })
    .transform((v) => new Date(v)),
  capacity: z.number().int().min(2).max(256),
  entryFee: z.number().int().min(0).max(100000),
  participationPoints: z.number().int().min(0, '參賽點數不能是負數').max(10000, '參賽點數最多 10000').default(0),
  attendancePoints: z.number().int().min(0, '參賽積分不能是負數').max(500, '參賽積分最多 500').default(0),
  avatarFrameId: z.string().trim().min(1).max(200).nullable().default(null),
  customTitleId: z.string().trim().min(1).max(200).nullable().default(null),
  rankingBarId: z.string().trim().min(1).max(200).nullable().default(null),
  prizes: z
    .array(
      z.object({
        name: z.string().trim().min(1, '請填寫獎品').max(80),
      }),
    )
    .max(20, '最多 20 個獎項')
    .optional(),
  description: z.string().max(2000).default(''),
  game: z.enum(GAMES).default('beyblade'),
  format: z.enum(EVENT_FORMATS),
  formatOptions: formatOptionsSchema,
  registrationOpensAt: optionalDate,
  registrationClosesAt: optionalDate,
  publicRoster: z.boolean().default(true),
});

staffRouter.get(
  '/events',
  handle(async (req, res) => {
    requireStaff(req);
    const q = parse(
      z.object({
        date: z.string().optional(),
        // none：只列沒有歸屬賽季的賽事
        season: z.union([z.literal('none'), z.coerce.number().int().positive()]).optional(),
        venue: z.string().optional(),
      }),
      req.query,
    );
    const range = q.date ? dayRange(q.date) : {};
    res.json(await listEvents({ includeDrafts: true, seasonId: q.season === 'none' ? null : q.season, venueId: q.venue, ...range }));
  }),
);

/** 賽事只能歸到開放中的賽季 */
async function assertSeasonOpen(seasonId: number | null): Promise<void> {
  if (seasonId === null) return;
  const [season] = await db.select({ openForEvents: seasons.openForEvents }).from(seasons).where(eq(seasons.id, seasonId));
  if (!season) throw badRequest('找不到這個賽季');
  if (!season.openForEvents) throw badRequest('這個賽季已關閉，不能再加入賽事');
}

staffRouter.post(
  '/events',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const body = parse(eventSchema, req.body);
    assertGameFormat(body.game, body.format);
    assertHeatOptions(body.format, body.formatOptions);
    assertTeamOptions(body.format, body.formatOptions);
    assertBuyBack(body.format, body.formatOptions);
    await assertEventDecoration(db, body);
    await assertSeasonOpen(body.seasonId);
    const site = await siteVenue();
    if (!site) throw badRequest('尚未設定場地');
    const [created] = await db
      .insert(events)
      .values({
        ...body,
        prizes: body.prizes ?? [],
        venueId: site.id,
        registrationOpensAt: body.registrationOpensAt ?? null,
        registrationClosesAt: body.registrationClosesAt ?? null,
        state: 'draft',
      })
      .returning();
    res.status(201).json(await getStaffEventDetail(created!.id));
  }),
);

staffRouter.get(
  '/events/:id',
  handle(async (req, res) => {
    requireStaff(req);
    res.json(await getStaffEventDetail(idParam(req)));
  }),
);

staffRouter.patch(
  '/events/:id',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const id = idParam(req);
    const body = parse(eventSchema.partial(), req.body);
    const event = await getEventRow(id);
    if (event.state === 'finished' || event.state === 'cancelled') throw badRequest('已結束或已取消的賽事無法修改');
    if (event.rosterBuiltAt && (body.format !== undefined || body.formatOptions !== undefined)) {
      throw badRequest('賽程已產生，無法修改賽制');
    }
    if (event.rosterBuiltAt && body.game !== undefined && body.game !== event.game) throw badRequest('賽程已產生，無法修改遊戲');
    assertGameFormat(body.game ?? event.game, body.format ?? event.format);
    assertHeatOptions(body.format ?? event.format, body.formatOptions ?? event.formatOptions);
    assertTeamOptions(body.format ?? event.format, body.formatOptions ?? event.formatOptions);
    assertBuyBack(body.format ?? event.format, body.formatOptions ?? event.formatOptions);
    // 只送其中一個欄位時，其餘沿用原本設定；沒換裝飾就不重新檢查，避免裝飾停用後連其他欄位都存不了
    const decoration = {
      avatarFrameId: body.avatarFrameId === undefined ? event.avatarFrameId : body.avatarFrameId,
      customTitleId: body.customTitleId === undefined ? event.customTitleId : body.customTitleId,
      rankingBarId: body.rankingBarId === undefined ? event.rankingBarId : body.rankingBarId,
    };
    const decorationChanged =
      decoration.avatarFrameId !== event.avatarFrameId || decoration.customTitleId !== event.customTitleId || decoration.rankingBarId !== event.rankingBarId;
    if (decorationChanged) await assertEventDecoration(db, decoration);
    // 沒換賽季就不檢查，賽季關閉後既有賽事仍可修改其他欄位
    if (body.seasonId !== undefined && body.seasonId !== event.seasonId) await assertSeasonOpen(body.seasonId);
    const { capacity, venueId: _venueId, ...rest } = body;
    // 團體賽的名額是隊伍數，改賽制或每隊人數也會改變能收的人數，要先確認放得下目前的正取
    const next = { format: body.format ?? event.format, formatOptions: body.formatOptions ?? event.formatOptions, capacity: capacity ?? event.capacity };
    const seatsChanged = eventSeats(next) !== eventSeats(event);
    if (seatsChanged && !event.rosterBuiltAt) await assertSeatsFit(db, id, next);
    if (Object.keys(rest).length) await db.update(events).set(rest).where(eq(events.id, id));
    if ((capacity !== undefined && capacity !== event.capacity) || seatsChanged) await updateCapacity(id, next.capacity);
    res.json(await getStaffEventDetail(id));
  }),
);

staffRouter.post(
  '/events/:id/photos',
  (req, _res, next) => {
    try {
      requireStaff(req, 'staff');
      next();
    } catch (err) {
      next(err);
    }
  },
  upload.array('photos', 12),
  handle(async (req, res) => {
    const id = idParam(req);
    const files = Array.isArray(req.files) ? req.files : [];
    if (files.length === 0) throw badRequest('請選擇圖片');
    try {
      await addEventPhotos(id, files.map((file) => file.filename));
    } catch (err) {
      await Promise.all(files.map((file) => unlink(path.join(env.uploadDir, file.filename)).catch(() => {})));
      throw err;
    }
    res.status(201).json(await getStaffEventDetail(id));
  }),
);

staffRouter.delete(
  '/events/:id/photos/:photoId',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const id = idParam(req);
    const filename = await deleteEventPhoto(id, idParam(req, 'photoId'));
    await unlink(path.join(env.uploadDir, filename)).catch(() => {});
    res.json(await getStaffEventDetail(id));
  }),
);

staffRouter.post(
  '/events/:id/cover',
  (req, _res, next) => {
    try {
      requireStaff(req, 'staff');
      next();
    } catch (err) {
      next(err);
    }
  },
  upload.single('cover'),
  handle(async (req, res) => {
    const id = idParam(req);
    const file = req.file;
    if (!file) throw badRequest('請選擇圖片');
    await getEventRow(id).catch(async (err) => {
      await unlink(file.path).catch(() => {});
      throw err;
    });
    await setEventCover(id, file);
    res.json(await getStaffEventDetail(id));
  }),
);

staffRouter.delete(
  '/events/:id/cover',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const id = idParam(req);
    await getEventRow(id);
    await setEventCover(id, null);
    res.json(await getStaffEventDetail(id));
  }),
);

const STATE_TRANSITIONS: Record<string, string[]> = {
  draft: ['registration', 'cancelled'],
  registration: ['draft', 'check_in', 'cancelled'],
  check_in: ['registration', 'cancelled'],
};

staffRouter.post(
  '/events/:id/state',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const id = idParam(req);
    const { state } = parse(z.object({ state: z.enum(['draft', 'registration', 'check_in', 'cancelled']) }), req.body);
    const pushes = await db.transaction(async (tx) => {
      const event = await lockEvent(tx, id);
      if (!STATE_TRANSITIONS[event.state]?.includes(state)) {
        throw badRequest(`無法從「${STATE_LABELS[event.state]}」改為「${STATE_LABELS[state]}」`);
      }
      const [updated] = await tx.update(events).set({ state }).where(eq(events.id, id)).returning();
      if (state === 'cancelled' || state === 'draft') await refundAllPodium(tx, event, state === 'cancelled' ? '賽事取消，退回投入點數' : '賽事暫停開放，退回投入點數');
      if (state === 'cancelled') {
        const active = await tx
          .select()
          .from(entries)
          .where(and(eq(entries.eventId, id), inArray(entries.status, ['confirmed', 'waitlisted'])));
        const items = active.map((e) => ({ userId: e.userId, title: '賽事已取消', body: `「${event.name}」已取消，現場不需報到。`, eventId: id }));
        await createNotifications(tx, items);
        return items;
      }
      return applyPromotions(tx, updated!);
    });
    await sendPush(pushes);
    res.json(await getStaffEventDetail(id));
  }),
);

staffRouter.post(
  '/events/:id/start',
  handle(async (req, res) => {
    requireStaff(req, 'referee');
    const id = idParam(req);
    await startEvent(id);
    res.json(await getStaffEventDetail(id));
  }),
);

staffRouter.post(
  '/events/:id/reopen-check-in',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const id = idParam(req);
    await reopenCheckIn(id);
    res.json(await getStaffEventDetail(id));
  }),
);

staffRouter.post(
  '/events/:id/finish',
  handle(async (req, res) => {
    requireStaff(req, 'referee');
    const id = idParam(req);
    await finishEvent(id);
    res.json(await getStaffEventDetail(id));
  }),
);

staffRouter.get(
  '/events/:id/board',
  handle(async (req, res) => {
    requireStaff(req);
    const id = idParam(req);
    res.json({ ...(await getBoard(id)), canFinish: await canFinish(id), lateEntry: await lateEntryStatus(id), replacement: await replacementStatus(id) });
  }),
);

/* ---------- 指定冠亞戰對手（只有站長帳號 admin，其他管理員也不行） ---------- */

staffRouter.get(
  '/events/:id/final-pair',
  handle(async (req, res) => {
    requireOwner(req);
    res.json(await getFinalPair(idParam(req)));
  }),
);

staffRouter.put(
  '/events/:id/final-pair',
  handle(async (req, res) => {
    requireOwner(req);
    const body = parse(z.object({ userIds: z.tuple([z.number().int().positive(), z.number().int().positive()]).nullable() }), req.body);
    res.json(await setFinalPair(idParam(req), body.userIds));
  }),
);

/* ---------- 下注（只有管理員） ---------- */

staffRouter.get(
  '/events/:id/bets',
  handle(async (req, res) => {
    await requireFeatureFor('betting', requireStaff(req, 'admin'));
    res.json(await staffEventBets(idParam(req)));
  }),
);

staffRouter.put(
  '/events/:id/betting',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    await requireFeatureFor('betting', staff);
    const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
    res.json(await setEventBetting(staff, idParam(req), enabled));
  }),
);

/* ---------- 賽事抽獎 ---------- */

staffRouter.get(
  '/events/:id/draws',
  handle(async (req, res) => {
    requireStaff(req);
    res.json(await listStaffDraws(idParam(req)));
  }),
);

staffRouter.post(
  '/events/:id/draws',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    const id = idParam(req);
    const body = parse(
      z.object({
        count: z.number().int().min(1).max(MAX_DRAW_COUNT),
        excludeWon: z.boolean().default(true),
        // 買命的人依報名筆數增加中獎機會
        perEntry: z.boolean().default(false),
      }),
      req.body,
    );
    await createDraw(id, staff, body.count, body.excludeWon, body.perEntry);
    res.status(201).json(await listStaffDraws(id));
  }),
);

staffRouter.delete(
  '/events/:id/draws',
  handle(async (req, res) => {
    // 清除會刪掉整場的抽獎結果，只有管理員可以
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    await clearDraws(id, staff);
    res.json(await listStaffDraws(id));
  }),
);

/* ---------- 報名與報到 ---------- */

/** 單淘汰開賽後現場補報：直接報到並填進首輪輪空位；只有管理員以上可以，裁判不行 */
staffRouter.post(
  '/events/:id/late-entry',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    const body = parse(z.object({ userId: z.number().int().positive() }), req.body);
    await addLateEntry(id, body.userId, staff);
    res.status(201).json(await getStaffEventDetail(id));
  }),
);

/** 已排好的賽程上，把還沒開打的選手換成另一位選手；只有管理員以上可以，裁判不行 */
staffRouter.post(
  '/events/:id/replace-entry',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const id = idParam(req);
    const body = parse(z.object({ outgoingEntryId: z.number().int().positive(), userId: z.number().int().positive() }), req.body);
    await replaceEntry(id, body.outgoingEntryId, body.userId, staff);
    res.json(await getStaffEventDetail(id));
  }),
);

staffRouter.post(
  '/events/:id/entries',
  handle(async (req, res) => {
    requireStaff(req, 'referee');
    const id = idParam(req);
    const body = parse(z.object({ userId: z.number().int().positive(), reserved: z.boolean().default(false) }), req.body);
    await staffAddEntry(id, body.userId, body.reserved);
    res.status(201).json(await getStaffEventDetail(id));
  }),
);

/* ---------- 團體賽隊伍（開賽前現場組隊） ---------- */

const squadNameSchema = z.object({ name: z.string().max(30, '隊名最多 30 個字') });

staffRouter.post(
  '/events/:id/squads',
  handle(async (req, res) => {
    requireStaff(req, 'referee');
    const id = idParam(req);
    await createSquad(id, parse(squadNameSchema, req.body).name);
    res.status(201).json(await getStaffEventDetail(id));
  }),
);

staffRouter.patch(
  '/events/:id/squads/:squadId',
  handle(async (req, res) => {
    requireStaff(req, 'referee');
    const id = idParam(req);
    await renameSquad(id, idParam(req, 'squadId'), parse(squadNameSchema, req.body).name);
    res.json(await getStaffEventDetail(id));
  }),
);

staffRouter.delete(
  '/events/:id/squads/:squadId',
  handle(async (req, res) => {
    requireStaff(req, 'referee');
    const id = idParam(req);
    await deleteSquad(id, idParam(req, 'squadId'));
    res.json(await getStaffEventDetail(id));
  }),
);

staffRouter.post(
  '/events/:id/squads/:squadId/check-in',
  handle(async (req, res) => {
    const staff = requireCheckIn(req);
    const id = idParam(req);
    await checkInSquad(id, idParam(req, 'squadId'), staff.id);
    res.json(await getStaffEventDetail(id));
  }),
);

staffRouter.post(
  '/events/:id/squads/:squadId/undo-check-in',
  handle(async (req, res) => {
    requireCheckIn(req);
    const id = idParam(req);
    await undoSquadCheckIn(id, idParam(req, 'squadId'));
    res.json(await getStaffEventDetail(id));
  }),
);

staffRouter.post(
  '/events/:id/squads/:squadId/rebuy',
  handle(async (req, res) => {
    requireStaff(req, 'referee');
    const id = idParam(req);
    await staffRebuySquad(id, idParam(req, 'squadId'));
    res.status(201).json(await getStaffEventDetail(id));
  }),
);

staffRouter.put(
  '/events/:id/entries/:entryId/squad',
  handle(async (req, res) => {
    requireStaff(req, 'referee');
    const id = idParam(req);
    const body = parse(z.object({ squadId: z.number().int().positive().nullable() }), req.body);
    await assignSquad(id, idParam(req, 'entryId'), body.squadId);
    res.json(await getStaffEventDetail(id));
  }),
);

staffRouter.post(
  '/events/:id/check-in',
  handle(async (req, res) => {
    const staff = requireCheckIn(req);
    const body = parse(z.object({ code: z.string().trim().min(1).max(200) }), req.body);
    const userId = verifyCheckInCode(body.code);
    if (userId === null) throw badRequest('無法辨識這個報到碼，請選手重新整理後再掃');
    res.json(await checkInByUser(idParam(req), userId, staff.id));
  }),
);

async function entryEventId(entryId: number): Promise<number> {
  const [row] = await db.select({ eventId: entries.eventId }).from(entries).where(eq(entries.id, entryId));
  if (!row) throw notFound('找不到這筆報名');
  return row.eventId;
}

staffRouter.post(
  '/entries/:id/check-in',
  handle(async (req, res) => {
    const staff = requireCheckIn(req);
    const id = idParam(req);
    await checkInByEntry(id, staff.id);
    res.json(await getStaffEventDetail(await entryEventId(id)));
  }),
);

staffRouter.post(
  '/entries/:id/undo-check-in',
  handle(async (req, res) => {
    requireCheckIn(req);
    const id = idParam(req);
    await undoCheckIn(id);
    res.json(await getStaffEventDetail(await entryEventId(id)));
  }),
);

staffRouter.post(
  '/entries/:id/reserve',
  handle(async (req, res) => {
    requireStaff(req, 'referee');
    const id = idParam(req);
    const body = parse(z.object({ reserved: z.boolean() }), req.body);
    await setReserved(id, body.reserved);
    res.json(await getStaffEventDetail(await entryEventId(id)));
  }),
);

staffRouter.post(
  '/entries/:id/cancel',
  handle(async (req, res) => {
    requireStaff(req, 'referee');
    const id = idParam(req);
    await cancelEntry(id, { staff: true });
    res.json(await getStaffEventDetail(await entryEventId(id)));
  }),
);

/* ---------- 公告與名單 ---------- */

staffRouter.get(
  '/announcement',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const q = parse(z.object({ date: z.string().optional() }), req.query);
    const date = q.date ?? taipeiDate();
    const venue = await siteVenue();
    if (!venue) throw notFound('尚未設定場地');
    // 公告只列還能報名或報到的賽事；已取消、進行中、已結束的都不貼
    const list = (await listEvents({ ...dayRange(date) })).filter((e) => e.state !== 'cancelled' && e.state !== 'running' && e.state !== 'finished');
    const [, month, day] = date.split('-');
    const lines = [`FUNPLANET ${Number(month)}/${Number(day)} 今日賽事`, ''];
    if (list.length === 0) lines.push('今日暫無賽事');
    for (const e of list) {
      const open = e.seats - e.confirmed;
      const seat = open > 0 ? `尚有 ${open} 個名額` : `已額滿，候補 ${e.waitlisted} 人`;
      const quota = e.teamSize ? `名額 ${e.capacity} 隊（每隊 ${e.teamSize} 人）　正取 ${e.confirmed}/${e.seats} 人` : `正取 ${e.confirmed}/${e.capacity}`;
      lines.push(
        `${e.name}　${quota}　${seat}`,
        `報名連結：${env.publicUrl}/events/${e.id}`,
      );
      if (e !== list[list.length - 1]) lines.push('');
    }
    lines.push('', '名額已滿時依序候補，取消或未到會依候補順序補位。');
    res.json({ text: lines.join('\n'), date, events: list });
  }),
);

staffRouter.get(
  '/events/:id/roster.txt',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const id = idParam(req);
    const event = await getEventRow(id);
    if (event.state === 'cancelled') throw badRequest('賽事已取消，無法匯出參賽名單');
    const rows = await eventEntries(id);
    const playing = event.rosterBuiltAt
      ? rows.filter((r) => r.entry.status === 'confirmed')
      : rows.filter((r) => r.entry.status === 'confirmed' && (r.entry.checkedInAt || r.entry.reserved));
    if (playing.length === 0) throw badRequest('目前沒有已付款報到或保留席位的選手');
    const body = [`${event.name} 參賽名單（${playing.length} 人）`, '', ...playing.map((r, i) => `${i + 1}. ${r.name}　${r.memberNo}${r.teamName ? `　${r.teamName}` : ''}`)].join('\n');
    res
      .type('text/plain; charset=utf-8')
      .set('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${event.name}-參賽名單.txt`)}`)
      .send(body);
  }),
);

/* ---------- 判分 ---------- */

staffRouter.get(
  '/referee',
  handle(async (req, res) => {
    requireStaff(req);
    const running = await db.select().from(events).where(eq(events.state, 'running')).orderBy(asc(events.startsAt));
    const result = await Promise.all(
      running.map(async (event) => {
        const board = await getBoard(event.id);
        return {
          eventId: event.id,
          eventName: event.name,
          venueId: event.venueId,
          game: event.game,
          matches: board.matches.filter((m) => m.status === 'ready' || m.status === 'live'),
          heats: board.heats.filter((h) => h.status === 'ready' || h.status === 'live'),
        };
      }),
    );
    res.json(result);
  }),
);

staffRouter.get(
  '/matches/:id',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    res.json(await getMatchDetail(idParam(req), staff));
  }),
);

staffRouter.post(
  '/matches/:id/take',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    const id = idParam(req);
    await takeMatch(id, staff);
    res.json(await getMatchDetail(id, staff));
  }),
);

staffRouter.post(
  '/matches/:id/release',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    const id = idParam(req);
    const body = parse(z.object({ clearScores: z.boolean().default(false) }), req.body ?? {});
    await releaseMatch(id, staff, body.clearScores);
    res.json(await getMatchDetail(id, staff));
  }),
);

staffRouter.post(
  '/matches/:id/scores',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    const id = idParam(req);
    const body = parse(
      z.object({ entryId: z.number().int().positive(), finish: z.enum(FINISH_TYPES), memberEntryId: z.number().int().positive().nullable().default(null) }),
      req.body,
    );
    await addScore(id, staff, body.entryId, body.finish, body.memberEntryId);
    res.status(201).json(await getMatchDetail(id, staff));
  }),
);

staffRouter.delete(
  '/matches/:id/scores/:scoreId',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    const id = idParam(req);
    await deleteScore(id, idParam(req, 'scoreId'), staff);
    res.json(await getMatchDetail(id, staff));
  }),
);

staffRouter.post(
  '/matches/:id/complete',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    const id = idParam(req);
    await completeMatch(id, staff);
    res.json(await getMatchDetail(id, staff));
  }),
);

staffRouter.get(
  '/heats/:id',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    res.json(await getHeatDetail(idParam(req), staff));
  }),
);

staffRouter.post(
  '/heats/:id/take',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    const id = idParam(req);
    await takeHeat(id, staff);
    res.json(await getHeatDetail(id, staff));
  }),
);

staffRouter.post(
  '/heats/:id/release',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    const id = idParam(req);
    await releaseHeat(id, staff);
    res.json(await getHeatDetail(id, staff));
  }),
);

staffRouter.post(
  '/heats/:id/result',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    const id = idParam(req);
    const body = parse(z.object({ order: z.array(z.number().int().positive()).min(1).max(16) }), req.body);
    await submitHeat(id, staff, body.order);
    res.json(await getHeatDetail(id, staff));
  }),
);

staffRouter.post(
  '/heats/:id/reopen',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    const id = idParam(req);
    await reopenHeat(id, staff);
    res.json(await getHeatDetail(id, staff));
  }),
);

staffRouter.post(
  '/matches/:id/winner',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    const id = idParam(req);
    const body = parse(z.object({ entryId: z.number().int().positive() }), req.body);
    await setWinner(id, staff, body.entryId);
    res.json(await getMatchDetail(id, staff));
  }),
);

staffRouter.post(
  '/matches/:id/reopen',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    const id = idParam(req);
    await reopenMatch(id, staff);
    res.json(await getMatchDetail(id, staff));
  }),
);

staffRouter.post(
  '/matches/:id/cancel',
  handle(async (req, res) => {
    const staff = requireStaff(req);
    const id = idParam(req);
    await cancelMatch(id, staff);
    res.json(await getMatchDetail(id, staff));
  }),
);

/* ---------- 選手與戰隊 ---------- */

const MEMBER_PAGE_SIZE = 40;

staffRouter.get(
  '/members',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const q = parse(z.object({ q: z.string().trim().max(40).default(''), page: z.coerce.number().int().positive().default(1) }), req.query);
    const pattern = `%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const where = q.q
      ? or(ilike(users.displayName, pattern), ilike(users.memberNo, pattern), ilike(users.email, pattern), ilike(users.instagram, pattern), ilike(users.lineCommunity, pattern))
      : undefined;
    const [summary] = await db
      .select({
        total: sql<number>`count(*)::int`,
        incomplete: sql<number>`count(*) filter (where ${users.profileCompletedAt} is null)::int`,
      })
      .from(users)
      .where(where);
    const rows = await db
      .select({
        user: users,
        teamName: teams.name,
        provider: sql<string | null>`(
          select ${oauthAccounts.provider} from ${oauthAccounts}
          where ${oauthAccounts.userId} = ${users.id}
          order by case when ${oauthAccounts.provider} = 'google' then 0 else 1 end
          limit 1
        )`,
        staffUsername: sql<string | null>`(
          select ${staffAccounts.username} from ${staffAccounts}
          join ${oauthAccounts} on ${oauthAccounts.provider} = 'google' and ${oauthAccounts.subject} = ${staffAccounts.googleSub}
          where ${oauthAccounts.userId} = ${users.id} and ${staffAccounts.deletedAt} is null
          limit 1
        )`,
      })
      .from(users)
      .leftJoin(teams, eq(users.teamId, teams.id))
      .where(where)
      .orderBy(desc(users.id))
      .limit(MEMBER_PAGE_SIZE)
      .offset((q.page - 1) * MEMBER_PAGE_SIZE);
    res.json({
      total: summary?.total ?? 0,
      incomplete: summary?.incomplete ?? 0,
      page: q.page,
      pageSize: MEMBER_PAGE_SIZE,
      items: rows.map((r) => ({
        id: r.user.id,
        memberNo: r.user.memberNo,
        displayName: r.user.displayName,
        email: r.user.email,
        instagram: r.user.instagram,
        lineCommunity: r.user.lineCommunity,
        teamId: r.user.teamId,
        teamName: r.teamName,
        viceCaptain: r.user.viceCaptain,
        pointBalance: r.user.pointBalance,
        provider: r.provider,
        staffUsername: r.staffUsername,
        profileComplete: r.user.profileCompletedAt !== null,
        createdAt: r.user.createdAt.toISOString(),
      })),
    });
  }),
);

staffRouter.get(
  '/players',
  handle(async (req, res) => {
    // 館主登記勝負時也要找選手；裁判和館主只看得到名稱、編號與戰隊
    const staff = requireStaff(req, 'keeper');
    if (staff.role === 'keeper' && (await keeperChallengeIds(staff.id)).length === 0) throw forbidden();
    const limited = !isFullStaff(staff);
    const q = parse(z.object({ q: z.string().trim().max(40).default('') }), req.query);
    if (limited && !q.q) throw badRequest('請輸入搜尋選手的名稱、編號或 Email');
    const pattern = `%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const rows = await db
      .select({ user: users, teamName: teams.name })
      .from(users)
      .leftJoin(teams, eq(users.teamId, teams.id))
      .where(q.q ? or(ilike(users.displayName, pattern), ilike(users.memberNo, pattern), ilike(users.email, pattern)) : undefined)
      .orderBy(desc(users.id))
      .limit(40);
    res.json(
      rows.map((r) => limited ? {
        id: r.user.id, memberNo: r.user.memberNo, displayName: r.user.displayName, teamName: r.teamName,
      } : ({
        id: r.user.id,
        memberNo: r.user.memberNo,
        displayName: r.user.displayName,
        email: r.user.email,
        teamId: r.user.teamId,
        teamName: r.teamName,
        profileComplete: r.user.profileCompletedAt !== null,
        createdAt: r.user.createdAt.toISOString(),
      })),
    );
  }),
);

/* ---------- 以會員角度檢視前台（站長） ---------- */

staffRouter.post(
  '/members/:id/view-as',
  handle(async (req, res) => {
    const staff = requireOwner(req);
    const id = idParam(req);
    const [user] = await db.select().from(users).where(eq(users.id, id));
    if (!user) throw notFound('找不到這位會員');
    // 站長專屬功能不留稽核紀錄
    const expiresAt = await startView(res, staff.id, id);
    res.status(201).json({ expiresAt: expiresAt.toISOString() });
  }),
);

/** 後台登入已失效時也要能清掉檢視，所以不要求登入 */
staffRouter.post(
  '/view-as/end',
  handle(async (req, res) => {
    clearViewCookie(res);
    if (req.viewAs) {
      await endViews(req.viewAs.staff.id);
    }
    res.json({ ok: true });
  }),
);

staffRouter.patch(
  '/players/:id',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const id = idParam(req);
    const body = parse(
      z.object({
        displayName: z.string().trim().min(1).max(24).optional(),
        teamId: z.number().int().positive().nullable().optional(),
        viceCaptain: z.boolean().optional(),
      }),
      req.body,
    );
    await db.transaction(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, id));
      if (!user) throw notFound('找不到這位選手');
      if (body.teamId) {
        const [team] = await tx.select().from(teams).where(eq(teams.id, body.teamId));
        if (!team?.active) throw badRequest('找不到這支戰隊');
      }
      if (body.teamId !== undefined && body.teamId !== user.teamId) {
        await tx
          .update(teams)
          .set({ captainUserId: null })
          .where(and(eq(teams.captainUserId, id)));
        await moveToTeam(tx, id, body.teamId);
        if (body.teamId) await clearRequest(tx, id);
      }
      if (body.displayName !== undefined) await tx.update(users).set({ displayName: body.displayName }).where(eq(users.id, id));
      if (body.viceCaptain !== undefined) {
        const teamId = body.teamId !== undefined ? body.teamId : user.teamId;
        const [team] = teamId ? await tx.select().from(teams).where(eq(teams.id, teamId)).for('update') : [];
        if (!team) throw badRequest('這位選手沒有戰隊');
        await setViceCaptain(tx, team, id, body.viceCaptain);
      }
    });
    res.json({ ok: true });
  }),
);

staffRouter.get(
  '/teams',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const rows = await db
      .select({
        team: teams,
        members: sql<number>`count(${users.id})::int`,
        captainName: sql<string | null>`max(${users.displayName}) filter (where ${users.id} = ${teams.captainUserId})`,
      })
      .from(teams)
      .leftJoin(users, eq(users.teamId, teams.id))
      .groupBy(teams.id)
      .orderBy(desc(teams.active), asc(teams.name));
    res.set('cache-control', 'private, no-store').json(
      rows.map((r) => ({
        id: r.team.id,
        name: r.team.name,
        venueId: r.team.venueId,
        active: r.team.active,
        captainUserId: r.team.captainUserId,
        captainName: r.captainName,
        members: r.members,
        logoUrl: r.team.logoPath ? `/uploads/${r.team.logoPath}` : null,
      })),
    );
  }),
);

const teamSchema = z.object({
  name: z.string().trim().min(1, '請填寫戰隊名稱').max(TEAM_NAME_MAX),
  venueId: z.string().nullable(),
  active: z.boolean().default(true),
  captainUserId: z.number().int().positive().nullable().default(null),
});

async function assertCaptainMember(teamId: number, captainUserId: number | null | undefined) {
  if (!captainUserId) return;
  const [user] = await db.select().from(users).where(eq(users.id, captainUserId));
  if (user?.teamId !== teamId) throw badRequest('隊長必須是這支戰隊的成員');
}

staffRouter.post(
  '/teams',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const body = parse(teamSchema.omit({ captainUserId: true }), req.body);
    const [clash] = await db.select().from(teams).where(eq(teams.name, body.name));
    if (clash) throw conflict('已有同名戰隊');
    const [created] = await db.insert(teams).values(body).returning();
    res.status(201).json(created);
  }),
);

staffRouter.patch(
  '/teams/:id',
  handle(async (req, res) => {
    const actor = requireStaff(req, 'staff');
    const id = idParam(req);
    const body = parse(teamSchema.partial(), req.body);
    if (body.name !== undefined && actor.role !== 'admin') throw forbidden('只有管理員可以更改戰隊名稱');
    if (body.name) {
      const [clash] = await db.select().from(teams).where(eq(teams.name, body.name));
      if (clash && clash.id !== id) throw conflict('已有同名戰隊');
    }
    await assertCaptainMember(id, body.captainUserId);
    const [updated] = await db.update(teams).set(body).where(eq(teams.id, id)).returning();
    // 副隊長升任隊長後就不再佔副隊長名額
    if (body.captainUserId) await db.update(users).set({ viceCaptain: false }).where(eq(users.id, body.captainUserId));
    if (!updated) throw notFound('找不到這支戰隊');
    // 停用的戰隊不再收人，等待中的申請一併取消
    if (!updated.active) await db.delete(teamJoinRequests).where(eq(teamJoinRequests.teamId, id));
    res.json(updated);
  }),
);

/* ---------- 帳號（管理員） ---------- */

const accountView = (a: typeof staffAccounts.$inferSelect) => ({
  id: a.id,
  username: a.username,
  displayName: a.displayName,
  role: a.role,
  canCheckIn: a.canCheckIn,
  active: a.active,
  mustChangePassword: a.mustChangePassword,
  googleEmail: a.googleSub ? a.googleEmail : null,
  hasPassword: a.passwordSet,
  createdAt: a.createdAt.toISOString(),
});

const usernameSchema = z
  .string()
  .trim()
  .min(3, '帳號至少 3 個字')
  .max(30, '帳號最多 30 個字')
  .regex(/^[a-z0-9._-]+$/, '帳號只能使用小寫英數、點、底線與連字號')
  .refine((v) => !v.startsWith('deleted.'), '帳號不能以 deleted. 開頭')
  .refine((v) => v !== OWNER_USERNAME, `「${OWNER_USERNAME}」保留給站長帳號`);

/** 站長帳號只有本人能動，否則其他管理員重設密碼就能取得站長權限；帳號名稱連本人也不能改 */
async function assertOwnerProtected(me: StaffUser, id: number, renaming = false) {
  const [target] = await db.select().from(staffAccounts).where(eq(staffAccounts.id, id));
  if (!target || !isOwnerAccount(target)) return;
  if (me.id !== id) throw forbidden('站長帳號只有本人可以變更');
  if (renaming) throw forbidden('站長的帳號不能改名');
}

staffRouter.get(
  '/accounts',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const rows = await db.select().from(staffAccounts).where(isNull(staffAccounts.deletedAt)).orderBy(asc(staffAccounts.id));
    res.json(rows.map(accountView));
  }),
);

staffRouter.post(
  '/accounts',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const body = parse(
      z.object({
        username: usernameSchema,
        displayName: z.string().trim().min(1).max(24),
        role: z.enum(STAFF_ROLES),
        canCheckIn: z.boolean().default(false),
      }),
      req.body,
    );
    const [clash] = await db.select().from(staffAccounts).where(eq(staffAccounts.username, body.username));
    if (clash) throw conflict('這個帳號已被使用');
    const password = initialPassword();
    const [created] = await db
      .insert(staffAccounts)
      .values({ ...body, passwordHash: await hashPassword(password), mustChangePassword: true })
      .returning();
    res.status(201).json({ account: accountView(created!), initialPassword: password });
  }),
);

staffRouter.patch(
  '/accounts/:id',
  handle(async (req, res) => {
    const me = requireStaff(req, 'admin');
    const id = idParam(req);
    const body = parse(
      z.object({
        username: usernameSchema.optional(),
        displayName: z.string().trim().min(1).max(24).optional(),
        role: z.enum(STAFF_ROLES).optional(),
        canCheckIn: z.boolean().optional(),
        active: z.boolean().optional(),
      }),
      req.body,
    );
    await assertOwnerProtected(me, id, body.username !== undefined);
    if (id === me.id && (body.active === false || (body.role && body.role !== 'admin'))) throw forbidden('不能停用自己或移除自己的管理員權限');
    if (body.username) {
      const [clash] = await db.select({ id: staffAccounts.id }).from(staffAccounts).where(eq(staffAccounts.username, body.username));
      if (clash && clash.id !== id) throw conflict('這個帳號已被使用');
    }
    const [updated] = await db
      .update(staffAccounts)
      .set(body)
      .where(and(eq(staffAccounts.id, id), isNull(staffAccounts.deletedAt)))
      .returning();
    if (!updated) throw notFound('找不到這個帳號');
    if (body.active === false) await endStaffSessions(id);
    res.json(accountView(updated));
  }),
);

staffRouter.post(
  '/accounts/:id/reset-password',
  handle(async (req, res) => {
    const me = requireStaff(req, 'admin');
    const id = idParam(req);
    await assertOwnerProtected(me, id);
    const password = initialPassword();
    const [updated] = await db
      .update(staffAccounts)
      .set({ passwordHash: await hashPassword(password), mustChangePassword: true, passwordSet: true })
      .where(and(eq(staffAccounts.id, id), isNull(staffAccounts.deletedAt)))
      .returning();
    if (!updated) throw notFound('找不到這個帳號');
    await endStaffSessions(id);
    res.json({ account: accountView(updated), initialPassword: password });
  }),
);

/**
 * 把會員設為工作人員：建立工作人員帳號並綁定這位會員登入用的 Google 帳號。
 * 新帳號沒有密碼，只能用 Google 登入；需要密碼時由管理員重設。
 */
staffRouter.post(
  '/members/:id/staff-account',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const id = idParam(req);
    const body = parse(
      z.object({
        username: usernameSchema,
        displayName: z.string().trim().min(1).max(24),
        role: z.enum(STAFF_ROLES),
        canCheckIn: z.boolean().default(false),
      }),
      req.body,
    );
    const [member] = await db
      .select({ email: users.email, subject: oauthAccounts.subject })
      .from(users)
      .leftJoin(oauthAccounts, and(eq(oauthAccounts.userId, users.id), eq(oauthAccounts.provider, 'google')))
      .where(eq(users.id, id));
    if (!member) throw notFound('找不到這位會員');
    if (!member.subject) throw badRequest('這位會員沒有用 Google 登入過，無法設為工作人員');
    const [bound] = await db
      .select({ username: staffAccounts.username })
      .from(staffAccounts)
      .where(and(eq(staffAccounts.googleSub, member.subject), isNull(staffAccounts.deletedAt)));
    if (bound) throw conflict(`這位會員已經是工作人員（帳號 ${bound.username}）`);
    const [clash] = await db.select().from(staffAccounts).where(eq(staffAccounts.username, body.username));
    if (clash) throw conflict('這個帳號已被使用');
    const [created] = await db
      .insert(staffAccounts)
      .values({
        ...body,
        passwordHash: await hashPassword(randomToken(24)),
        passwordSet: false,
        mustChangePassword: false,
        googleSub: member.subject,
        googleEmail: member.email,
      })
      .returning();
    res.status(201).json(accountView(created!));
  }),
);

/** 解除其他帳號的 Google 綁定，例如換了 Google 帳號或綁錯；站長帳號只有本人能解除 */
staffRouter.post(
  '/accounts/:id/unlink-google',
  handle(async (req, res) => {
    const me = requireStaff(req, 'admin');
    const id = idParam(req);
    await assertOwnerProtected(me, id);
    const [target] = await db.select().from(staffAccounts).where(and(eq(staffAccounts.id, id), isNull(staffAccounts.deletedAt)));
    if (!target) throw notFound('找不到這個帳號');
    if (!target.passwordSet) throw badRequest('這個帳號只能用 Google 登入，解除綁定後就無法登入。請先重設密碼');
    const [updated] = await db
      .update(staffAccounts)
      .set({ googleSub: null, googleEmail: null })
      .where(and(eq(staffAccounts.id, id), isNull(staffAccounts.deletedAt)))
      .returning();
    if (!updated) throw notFound('找不到這個帳號');
    await endStaffSessions(id);
    res.json(accountView(updated));
  }),
);

/**
 * 刪除帳號：判分、報到、發點等紀錄還指向這個帳號，所以只標記刪除並停用，紀錄上仍顯示原本的名稱。
 * 帳號名稱改成 deleted.<id>.<原帳號>，讓原本的帳號名稱可以再給新帳號使用。
 */
staffRouter.delete(
  '/accounts/:id',
  handle(async (req, res) => {
    const me = requireStaff(req, 'admin');
    const id = idParam(req);
    if (id === me.id) throw forbidden('不能刪除自己的帳號');
    await assertOwnerProtected(me, id);
    const [before] = await db.select().from(staffAccounts).where(and(eq(staffAccounts.id, id), isNull(staffAccounts.deletedAt)));
    if (!before) throw notFound('找不到這個帳號');
    await db
      .update(staffAccounts)
      .set({ active: false, deletedAt: new Date(), username: `deleted.${id}.${before.username}`, googleSub: null, googleEmail: null })
      .where(eq(staffAccounts.id, id));
    await endStaffSessions(id);
    res.status(204).end();
  }),
);

/* ---------- 以其他工作人員身分檢視後台（站長） ---------- */

staffRouter.post(
  '/accounts/:id/view-as',
  handle(async (req, res) => {
    const owner = requireOwner(req);
    const id = idParam(req);
    const [target] = await db.select().from(staffAccounts).where(and(eq(staffAccounts.id, id), isNull(staffAccounts.deletedAt)));
    if (!target) throw notFound('找不到這個帳號');
    if (target.id === owner.id || isOwnerAccount(target)) throw badRequest('不能檢視自己的帳號');
    if (!canBeViewed(target)) throw badRequest('只能檢視啟用中、已設定密碼的帳號');
    // 站長專屬功能不留稽核紀錄
    const expiresAt = await startStaffView(res, owner.id, id);
    res.status(201).json({ expiresAt: expiresAt.toISOString() });
  }),
);

/** 後台登入已失效時也要能清掉檢視，所以不要求登入 */
staffRouter.post(
  '/staff-view/end',
  handle(async (req, res) => {
    clearStaffViewCookie(res);
    if (req.staffView) {
      await endStaffViews(req.staffView.owner.id);
    }
    res.json({ ok: true });
  }),
);

/* ---------- 賽季與場地（管理員） ---------- */


const noticeSchema = z.object({
  active: z.boolean(),
  title: z.string().trim().max(40, '標題最多 40 字'),
  body: z.string().trim().max(600, '內文最多 600 字'),
});

staffRouter.get(
  '/notice',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    res.json(toStaffNotice(await readSiteNotice()));
  }),
);

staffRouter.patch(
  '/notice',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const body = parse(noticeSchema, req.body);
    const [updated] = await db.update(siteNotice).set({ ...body, updatedAt: new Date() }).where(eq(siteNotice.id, 1)).returning();
    const row = updated ?? (await db.insert(siteNotice).values({ id: 1, ...body }).returning())[0]!;
    res.json(toStaffNotice(row));
  }),
);

staffRouter.post(
  '/notice/image',
  (req, _res, next) => {
    try {
      requireStaff(req, 'admin');
      next();
    } catch (err) {
      next(err);
    }
  },
  upload.single('notice'),
  handle(async (req, res) => {
    const file = req.file;
    if (!file) throw badRequest('請選擇圖片');
    const current = await readSiteNotice();
    const [updated] = await db
      .update(siteNotice)
      .set({ imagePath: file.filename, updatedAt: new Date() })
      .where(eq(siteNotice.id, 1))
      .returning();
    if (current.imagePath) await unlink(path.join(env.uploadDir, current.imagePath)).catch(() => {});
    res.json(toStaffNotice(updated!));
  }),
);

staffRouter.delete(
  '/notice/image',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const current = await readSiteNotice();
    const [updated] = await db.update(siteNotice).set({ imagePath: null, updatedAt: new Date() }).where(eq(siteNotice.id, 1)).returning();
    if (current.imagePath) await unlink(path.join(env.uploadDir, current.imagePath)).catch(() => {});
    res.json(toStaffNotice(updated!));
  }),
);

// Display-only ranking override, scoped to one season.
const rankZeroPlayer = async (userId: number | null) => {
  if (userId === null) return null;
  const [player] = await db.select({ id: users.id, displayName: users.displayName, memberNo: users.memberNo })
    .from(users).where(eq(users.id, userId));
  return player ?? null;
};

staffRouter.get('/seasons/:id/rank-zero', handle(async (req, res) => {
  requireStaff(req, 'staff');
  const [season] = await db.select().from(seasons).where(eq(seasons.id, idParam(req)));
  if (!season) throw notFound('找不到這個賽季');
  res.json({ player: await rankZeroPlayer(season.rankZeroUserId) });
}));

staffRouter.put('/seasons/:id/rank-zero', handle(async (req, res) => {
  requireStaff(req, 'admin');
  const { userId } = parse(z.object({ userId: z.number().int().positive().nullable() }), req.body);
  const player = await rankZeroPlayer(userId);
  if (userId !== null && !player) throw notFound('找不到這位選手');
  const [updated] = await db.update(seasons).set({ rankZeroUserId: userId })
    .where(eq(seasons.id, idParam(req))).returning();
  if (!updated) throw notFound('找不到這個賽季');
  res.json({ player });
}));

const seasonSchema = z.object({
  name: z.string().trim().min(1).max(30),
  startsAt: z
    .string()
    .datetime({ offset: true })
    .transform((v) => new Date(v)),
  endsAt: z
    .string()
    .datetime({ offset: true })
    .transform((v) => new Date(v)),
  announcement: z.string().max(4000).default(''),
  qualifiers: z.object({
    individual: z.number().int().min(0).max(64),
    team: z.number().int().min(0).max(64),
  }),
  /** 空字串視為沒填，稱號改用賽季名稱 */
  titleShortName: z.string().trim().max(12).nullish().transform((v) => v || null),
  openForEvents: z.boolean().optional(),
  teamScoringLimit: z.number().int().positive().max(2_147_483_647).nullish(),
});

const seasonView = (row: typeof seasons.$inferSelect) => ({
  ...toSeason(row),
});

staffRouter.get(
  '/seasons',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    const rows = await db.select().from(seasons).orderBy(desc(seasons.startsAt));
    res.json(rows.map(seasonView));
  }),
);

staffRouter.post(
  '/seasons',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const body = parse(seasonSchema, req.body);
    if (body.endsAt <= body.startsAt) throw badRequest('結束日期需晚於開始日期');
    const [created] = await db.insert(seasons).values(body).returning();
    res.status(201).json(seasonView(created!));
  }),
);

staffRouter.patch(
  '/seasons/:id',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const body = parse(seasonSchema.partial(), req.body);
    const [updated] = await db.update(seasons).set(body).where(eq(seasons.id, idParam(req))).returning();
    if (!updated) throw notFound('找不到這個賽季');
    if (updated.endsAt <= updated.startsAt) throw badRequest('結束日期需晚於開始日期');
    res.json(seasonView(updated));
  }),
);

staffRouter.post(
  '/seasons/:id/poster',
  (req, _res, next) => {
    try {
      requireStaff(req, 'admin');
      next();
    } catch (err) {
      next(err);
    }
  },
  upload.single('poster'),
  handle(async (req, res) => {
    const id = idParam(req);
    const file = req.file;
    if (!file) throw badRequest('請選擇圖片');
    const [season] = await db.select().from(seasons).where(eq(seasons.id, id));
    if (!season) {
      await unlink(file.path).catch(() => {});
      throw notFound('找不到這個賽季');
    }
    const [updated] = await db.update(seasons).set({ posterPath: file.filename }).where(eq(seasons.id, id)).returning();
    if (season.posterPath) await unlink(path.join(env.uploadDir, season.posterPath)).catch(() => {});
    res.json(seasonView(updated!));
  }),
);

staffRouter.delete(
  '/seasons/:id/poster',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const id = idParam(req);
    const [season] = await db.select().from(seasons).where(eq(seasons.id, id));
    if (!season) throw notFound('找不到這個賽季');
    const [updated] = await db.update(seasons).set({ posterPath: null }).where(eq(seasons.id, id)).returning();
    if (season.posterPath) await unlink(path.join(env.uploadDir, season.posterPath)).catch(() => {});
    res.json(seasonView(updated!));
  }),
);

/** 換掉或移除某個選項的排名圖後，沒有其他選項還在用的舊檔才刪 */
async function dropUnusedBanner(file: string | undefined, banners: RankingBanners) {
  if (file && !Object.values(banners).includes(file)) await unlink(path.join(env.uploadDir, file)).catch(() => {});
}

staffRouter.post(
  '/seasons/:id/ranking/:slot',
  (req, _res, next) => {
    try {
      requireStaff(req, 'admin');
      next();
    } catch (err) {
      next(err);
    }
  },
  upload.single('ranking'),
  handle(async (req, res) => {
    const id = idParam(req);
    const file = req.file;
    if (!file) throw badRequest('請選擇圖片');
    const slot = RANKING_SLOT_KEYS.find((s) => s === req.params.slot);
    const [season] = await db.select().from(seasons).where(eq(seasons.id, id));
    if (!season || !slot) {
      await unlink(file.path).catch(() => {});
      throw notFound(season ? '沒有這個排名選項' : '找不到這個賽季');
    }
    const previous = season.rankingBanners[slot];
    const banners = { ...season.rankingBanners, [slot]: file.filename };
    const [updated] = await db.update(seasons).set({ rankingBanners: banners }).where(eq(seasons.id, id)).returning();
    await dropUnusedBanner(previous, banners);
    res.json(seasonView(updated!));
  }),
);

staffRouter.delete(
  '/seasons/:id/ranking/:slot',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const id = idParam(req);
    const slot = parse(z.enum(RANKING_SLOT_KEYS), req.params.slot);
    const [season] = await db.select().from(seasons).where(eq(seasons.id, id));
    if (!season) throw notFound('找不到這個賽季');
    const previous = season.rankingBanners[slot];
    const banners = { ...season.rankingBanners };
    delete banners[slot];
    const [updated] = await db.update(seasons).set({ rankingBanners: banners }).where(eq(seasons.id, id)).returning();
    await dropUnusedBanner(previous, banners);
    res.json(seasonView(updated!));
  }),
);

staffRouter.get(
  '/seasons/:id/points/:userId',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    res.json(await playerSeasonLedger(idParam(req), idParam(req, 'userId'), gameQuery(req.query)));
  }),
);

staffRouter.post(
  '/seasons/:id/points',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const body = parse(
      z.object({
        userId: z.number().int().positive(),
        delta: z.number().int().min(-100).max(100),
        reason: z.string().trim().min(1).max(200),
        applyToTeam: z.boolean().default(true),
        eventId: z.number().int().positive().optional(),
        game: z.enum(GAMES).default('beyblade'),
      }),
      req.body,
    );
    await adjustSeasonPoints({ seasonId: idParam(req), ...body, staffId: staff.id });
    res.status(201).json(await playerSeasonLedger(idParam(req), body.userId, body.game));
  }),
);

staffRouter.get(
  '/seasons/:id/teams/:teamId/points',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    res.json(await teamSeasonLedger(idParam(req), idParam(req, 'teamId'), gameQuery(req.query)));
  }),
);

staffRouter.post(
  '/seasons/:id/team-points',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    const body = parse(
      z.object({
        teamId: z.number().int().positive(),
        delta: z.number().int().min(-100).max(100).refine((v) => v !== 0, '增減不能是 0'),
        reason: z.string().trim().min(1).max(200),
        game: z.enum(GAMES).default('beyblade'),
      }),
      req.body,
    );
    await adjustTeamPoints({ seasonId: idParam(req), ...body, staffId: staff.id });
    res.status(201).json(await teamSeasonLedger(idParam(req), body.teamId, body.game));
  }),
);

/** 掃選手「我的」頁面上的會員碼找出是誰 */
staffRouter.post(
  '/players/lookup',
  handle(async (req, res) => {
    // 館主（被指定負責挑戰的裁判）登記勝負時也要掃會員碼
    const staff = requireStaff(req, 'keeper');
    if (!isFullStaff(staff) && (await keeperChallengeIds(staff.id)).length === 0) throw forbidden();
    const body = parse(z.object({ code: z.string().trim().min(1).max(200) }), req.body);
    const userId = verifyCheckInCode(body.code);
    if (userId === null) throw badRequest('無法辨識這個會員碼，請選手重新整理後再掃');
    const [row] = await db
      .select({ id: users.id, memberNo: users.memberNo, displayName: users.displayName, teamName: teams.name })
      .from(users)
      .leftJoin(teams, eq(users.teamId, teams.id))
      .where(eq(users.id, userId));
    if (!row) throw notFound('找不到這位選手');
    res.json(row);
  }),
);

staffRouter.get(
  '/seasons/:id/boards/:board/adjustments',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    res.json(await recentBoardAdjustments(idParam(req), parse(z.enum(MANUAL_BOARDS), req.params.board)));
  }),
);

staffRouter.get(
  '/seasons/:id/boards/:board/points/:userId',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    res.json(await boardLedger(idParam(req), parse(z.enum(MANUAL_BOARDS), req.params.board), idParam(req, 'userId')));
  }),
);

staffRouter.post(
  '/seasons/:id/boards/:board/points',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const board = parse(z.enum(MANUAL_BOARDS), req.params.board);
    const body = parse(
      z.object({
        userId: z.number().int().positive(),
        delta: z.number().int().min(-9999).max(9999).refine((v) => v !== 0, '增減不能是 0'),
        reason: z.string().trim().min(1).max(200),
        /** 同步發放的商城點數，和積分分開設定；0 表示不發 */
        points: z.number().int().min(0).max(1000).default(0),
      }),
      req.body,
    );
    await adjustBoardPoints({ seasonId: idParam(req), board, ...body, staffId: staff.id });
    res.status(201).json(await boardLedger(idParam(req), board, body.userId));
  }),
);

staffRouter.patch(
  '/seasons/:id/boards/:board/points/:adjustmentId',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const board = parse(z.enum(MANUAL_BOARDS), req.params.board);
    const body = parse(
      z.object({
        delta: z.number().int().min(-9999).max(9999).refine((v) => v !== 0, '增減不能是 0'),
        reason: z.string().trim().min(1).max(200),
      }),
      req.body,
    );
    const userId = await updateBoardAdjustment({ seasonId: idParam(req), board, adjustmentId: idParam(req, 'adjustmentId'), ...body, staffId: staff.id });
    res.json(await boardLedger(idParam(req), board, userId));
  }),
);

staffRouter.delete(
  '/seasons/:id/boards/:board/points/:adjustmentId',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const board = parse(z.enum(MANUAL_BOARDS), req.params.board);
    const userId = await deleteBoardAdjustment(idParam(req), board, idParam(req, 'adjustmentId'), staff.id);
    res.json(await boardLedger(idParam(req), board, userId));
  }),
);

staffRouter.get(
  '/seasons/:id/ichiban/settings',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    res.json(await seasonIchibanSettings(idParam(req)));
  }),
);

const ichibanSettingsBody = z.object({
  drawPrice: z.number().int().min(0).max(100000),
  grades: z
    .array(
      z.object({
        key: z.string().trim().regex(/^[a-z0-9-]{1,24}$/),
        label: z.string().trim().min(1).max(20),
        points: z.number().int().min(0).max(1000),
      }),
    )
    .max(20),
  euro: z.object({ enabled: z.boolean(), metric: z.enum(ICHIBAN_EURO_METRICS), minDraws: z.number().int().min(0).max(10000) }),
  africa: z.object({ enabled: z.boolean(), metric: z.enum(ICHIBAN_AFRICA_METRICS), minDraws: z.number().int().min(0).max(10000) }),
  whale: z.object({ enabled: z.boolean(), metric: z.enum(ICHIBAN_WHALE_METRICS) }),
});

staffRouter.put(
  '/seasons/:id/ichiban/settings',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'admin');
    res.json(await updateIchibanSettings(idParam(req), parse(ichibanSettingsBody, req.body), staff.id));
  }),
);

staffRouter.get(
  '/seasons/:id/ichiban/draws',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    res.json(await recentIchibanDraws(idParam(req)));
  }),
);

staffRouter.get(
  '/seasons/:id/ichiban/players/:userId',
  handle(async (req, res) => {
    requireStaff(req, 'staff');
    res.json(await ichibanLedger(idParam(req), idParam(req, 'userId')));
  }),
);

const drawFields = {
  draws: z.number().int().min(1).max(999),
  amount: z.number().int().min(0).max(1000000),
  hits: z.array(z.object({ key: z.string().min(1).max(24), count: z.number().int().min(0).max(999) })).max(20).default([]),
  note: z.string().max(200).default(''),
};

staffRouter.post(
  '/seasons/:id/ichiban/draws',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const body = parse(
      z.object({
        userId: z.number().int().positive(),
        ...drawFields,
        /** 同步發放的商城點數；0 表示不發 */
        points: z.number().int().min(0).max(1000).default(0),
      }),
      req.body,
    );
    await recordIchibanDraw({ seasonId: idParam(req), ...body, staffId: staff.id });
    res.status(201).json(await ichibanLedger(idParam(req), body.userId));
  }),
);


staffRouter.patch(
  '/seasons/:id/ichiban/draws/:drawId',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const body = parse(z.object(drawFields), req.body);
    const userId = await updateIchibanDraw({ seasonId: idParam(req), drawId: idParam(req, 'drawId'), ...body, staffId: staff.id });
    res.json(await ichibanLedger(idParam(req), userId));
  }),
);

staffRouter.delete(
  '/seasons/:id/ichiban/draws/:drawId',
  handle(async (req, res) => {
    const staff = requireStaff(req, 'staff');
    const userId = await deleteIchibanDraw(idParam(req), idParam(req, 'drawId'), staff.id);
    res.json(await ichibanLedger(idParam(req), userId));
  }),
);

staffRouter.get(
  '/seasons/:id/audit-logs',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const q = parse(
      z.object({ page: z.coerce.number().int().positive().default(1), pageSize: z.coerce.number().int().min(1).max(50).optional() }),
      req.query,
    );
    res.json(await seasonPointAudit(idParam(req), q.page, q.pageSize));
  }),
);

const auditFilterQuery = z.object({
  category: z.enum(AUDIT_CATEGORIES).optional(),
  staffId: z.coerce.number().int().positive().optional(),
  seasonId: z.coerce.number().int().positive().optional(),
  q: z.string().trim().max(60).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

function auditFilter(req: Request) {
  const q = parse(auditFilterQuery, req.query);
  return { ...q, q: q.q || undefined, from: q.from ? new Date(q.from) : undefined, to: q.to ? new Date(q.to) : undefined };
}

staffRouter.get(
  '/audit-logs',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const { page } = parse(z.object({ page: z.coerce.number().int().positive().default(1) }).passthrough(), req.query);
    res.json(await auditReport(auditFilter(req), page));
  }),
);

staffRouter.get(
  '/audit-logs/staff',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    res.json(await auditStaff());
  }),
);

staffRouter.get(
  '/audit-logs/export',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const csv = await auditReportCsv(auditFilter(req));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="audit-logs.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(csv);
  }),
);

staffRouter.put(
  '/venues/:id',
  handle(async (req, res) => {
    requireStaff(req, 'admin');
    const id = z
      .string()
      .regex(/^[a-z0-9-]{2,30}$/, '場地代號只能使用小寫英數與連字號')
      .parse(req.params.id);
    const body = parse(z.object({ name: z.string().trim().min(1).max(20), address: z.string().max(120).default(''), sort: z.number().int().default(0) }), req.body);
    const [existing] = await db.select().from(venues).where(eq(venues.id, id));
    if (!existing) throw badRequest('只服務單一場地，不能新增場地');
    await db.update(venues).set(body).where(eq(venues.id, id));
    res.json(await listVenues());
  }),
);

staffRouter.get(
  '/overview',
  handle(async (req, res) => {
    requireStaff(req);
    const q = parse(z.object({ date: z.string().optional() }), req.query);
    const date = q.date ?? taipeiDate();
    const list = await listEvents({ includeDrafts: true, ...dayRange(date) });
    const live = list.length
      ? await db
          .select({ eventId: matches.eventId, count: sql<number>`count(*)::int` })
          .from(matches)
          .where(and(inArray(matches.eventId, list.map((e) => e.id)), eq(matches.status, 'live')))
          .groupBy(matches.eventId)
      : [];
    const liveBy = new Map(live.map((l) => [l.eventId, l.count] as const));
    res.json({ date, events: list.map((e) => ({ ...e, liveMatches: liveBy.get(e.id) ?? 0 })) });
  }),
);

staffRouter.get(
  '/dashboard',
  handle(async (req, res) => {
    // 只開放站長本人的帳號，其他管理員也看不到
    const staff = requireStaff(req, 'admin');
    if (!canViewDashboard(staff)) throw forbidden('儀表板只開放 admin 帳號');
    const q = parse(z.object({ period: z.enum(DASHBOARD_PERIODS).default('month') }), req.query);
    res.json(await dashboard(q.period));
  }),
);
