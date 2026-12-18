import { equipAvatarFrame } from '../services/avatarFrames.js';
import { equipRankingBar, setRankingBarCarousel } from '../services/rankingBars.js';
import { mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { RECRUIT_MESSAGE_MAX, TEAM_ANNOUNCEMENT_MAX, TEAM_NAME_MAX, type MemberEntry, type Notification } from '@funplanet/shared';
import { waitlistPosition } from '@funplanet/domain';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { Router } from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { z } from 'zod';
import { checkInCode, randomToken, redemptionCode, safeEqual } from '../auth/crypto.js';
import { authorizationUrl, exchangeCode } from '../auth/google.js';
import { clearViewCookie, endSession, managedChild, requireAccount, requireMember, setActingUser, startSession } from '../auth/session.js';
import { db } from '../db/client.js';
import { entries, events, notifications, pushSubscriptions, teams, users } from '../db/schema.js';
import { env, googleEnabled } from '../env.js';
import { badRequest, forbidden, handle, HttpError, idParam, notFound, parse } from '../http.js';
import { cancelEntry, register } from '../services/entries.js';
import { createChild, household } from '../services/household.js';
import { deleteAnnouncement, postAnnouncement, setAnnouncementPinned } from '../services/teamGuild.js';
import { approveRequest, cancelRequest, createOwnTeam, captainSetViceCaptain, leaveTeam, managedTeam, rejectRequest, removeMember, requestToJoin, transferCaptain } from '../services/teamMembership.js';
import { memberCreateSquad, memberJoinSquad, memberLeaveSquad, memberRebuySquad, memberRegenerateCode, memberRemoveFromSquad } from '../services/squads.js';
import { getEventDetail, toEntryState } from '../services/events.js';
import { findOrCreateMember, teamRoster, toMember } from '../services/members.js';
import { claimQrMission, grantSignupMissions, memberLedger, memberRedemption, memberVouchers, redeem, shopOverview, signupNotices } from '../services/rewards.js';
import { createNotifications, sendPush } from '../services/notify.js';
import { setTeamFrame } from '../services/teamFrames.js';
import { challengeLog, listChallenges } from '../services/challenges.js';
import { claimStampTier, stampCard } from '../services/stampCard.js';
import { requireFeature } from '../services/features.js';
import { eventBets, placeBet, placePodiumBet } from '../services/bets.js';
import { equipTitle, equipTitleFrame } from '../services/titles.js';

const OAUTH_STATE_COOKIE = 'fp_oauth_state';

mkdirSync(env.uploadDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: env.uploadDir,
    filename: (_req, file, cb) => {
      const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' }[file.mimetype] ?? '';
      cb(null, `${file.fieldname === 'avatar' ? 'avatar' : 'team'}-${randomToken(9)}${ext}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)) cb(null, true);
    else cb(badRequest('只接受 PNG、JPG 或 WebP 圖片'));
  },
});

export const membersRouter = Router();

const VIEW_NO_CODE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#fff"/><text x="100" y="94" text-anchor="middle" font-family="sans-serif" font-size="18" fill="#444">檢視模式</text><text x="100" y="122" text-anchor="middle" font-family="sans-serif" font-size="18" fill="#444">不顯示 QR 碼</text></svg>';

/**
 * 以會員角度檢視時一律唯讀：只放行讀取，其餘方法在進到任何路由（含圖片上傳）之前就擋下，
 * 之後新增的路由也自動受保護。報到碼與領取碼等同會員本人的憑證，不提供。
 */
membersRouter.use((req, res, next) => {
  const reading = req.method === 'GET' || req.method === 'HEAD';
  if (req.viewAs) {
    if (!reading || /^\/google(\/|$)/i.test(req.path)) throw forbidden('目前是唯讀檢視，不能變更會員的任何資料');
    res.set('cache-control', 'private, no-store');
    if (/\/qr\/?$/i.test(req.path)) {
      res.type('image/svg+xml').send(VIEW_NO_CODE_SVG);
      return;
    }
  } else if (req.viewEnded) {
    // 檢視中的頁面還開著：第一次寫入先擋下，避免誤改到站長自己的會員帳號
    if (!reading) {
      clearViewCookie(res);
      throw forbidden('會員角度檢視已結束，請重新整理頁面');
    }
    if (/^\/me\/?$/i.test(req.path)) clearViewCookie(res);
  }
  next();
});

membersRouter.get(
  '/google',
  handle(async (_req, res) => {
    if (!googleEnabled()) throw badRequest('尚未設定 Google 登入');
    const state = randomToken(16);
    res.cookie(OAUTH_STATE_COOKIE, state, { httpOnly: true, sameSite: 'lax', secure: env.isProduction, maxAge: 10 * 60 * 1000, path: '/' });
    res.redirect(authorizationUrl(state));
  }),
);

membersRouter.get(
  '/google/callback',
  handle(async (req, res) => {
    const { code, state } = req.query;
    const expected = req.cookies?.[OAUTH_STATE_COOKIE];
    res.clearCookie(OAUTH_STATE_COOKIE, { path: '/' });
    if (typeof code !== 'string' || typeof state !== 'string' || typeof expected !== 'string' || !safeEqual(state, expected)) {
      res.redirect('/account?login=failed');
      return;
    }
    const profile = await exchangeCode(code);
    const user = await findOrCreateMember({ provider: 'google', subject: profile.sub, name: profile.name, email: profile.email, picture: profile.picture });
    await startSession(res, 'member', user.id);
    res.redirect('/account');
  }),
);

membersRouter.post(
  '/dev-login',
  handle(async (req, res) => {
    if (!env.devLogin) throw forbidden('測試登入未開啟');
    const body = parse(z.object({ name: z.string().trim().min(1).max(40) }), req.body);
    const user = await findOrCreateMember({ provider: 'dev', subject: body.name, name: body.name, email: null, picture: null });
    await startSession(res, 'member', user.id);
    res.json(await toMember(user));
  }),
);

membersRouter.post(
  '/logout',
  handle(async (req, res) => {
    await endSession(req, res, 'member');
    res.json({ ok: true });
  }),
);

membersRouter.get(
  '/me',
  handle(async (req, res) => {
    const member = await toMember(requireMember(req));
    res.json(req.viewAs ? { ...member, viewAs: { staffName: req.viewAs.staff.displayName, expiresAt: req.viewAs.expiresAt.toISOString() } } : member);
  }),
);

/* ---------- 家長帳號：管理小孩、切換身分 ---------- */

membersRouter.get(
  '/me/household',
  handle(async (req, res) => {
    res.json(await household(requireAccount(req), requireMember(req)));
  }),
);

membersRouter.post(
  '/me/children',
  handle(async (req, res) => {
    const account = requireAccount(req);
    const body = parse(z.object({ displayName: z.string().trim().min(1, '請填寫小孩的選手名稱').max(24, '選手名稱最多 24 字') }), req.body);
    const child = await createChild(account, body.displayName);
    // 小孩帳號建立時就算填完資料，註冊任務的點數發給小孩；推播會轉給家長
    const notices = await db.transaction(async (tx) => {
      const items = signupNotices(await grantSignupMissions(tx, child.id));
      await createNotifications(tx, items);
      return items;
    });
    await sendPush(notices);
    res.status(201).json({ childId: child.id, household: await household(account, requireMember(req)) });
  }),
);

membersRouter.post(
  '/me/switch',
  handle(async (req, res) => {
    const account = requireAccount(req);
    const body = parse(z.object({ userId: z.number().int().positive() }), req.body);
    let acting = account;
    if (body.userId !== account.id) {
      const child = await managedChild(account.id, body.userId);
      if (!child) throw forbidden('不能切換到這個帳號');
      acting = child;
    }
    await setActingUser(req, acting.id === account.id ? null : acting.id);
    res.json(await toMember(acting));
  }),
);

/** 家長在同一個畫面出示每位小孩的報到碼 */
membersRouter.get(
  '/me/household/:id/qr',
  handle(async (req, res) => {
    const account = requireAccount(req);
    const id = idParam(req);
    if (id !== account.id && !(await managedChild(account.id, id))) throw notFound('找不到這個帳號');
    const svg = await QRCode.toString(checkInCode(id), { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
    res.type('image/svg+xml').set('cache-control', 'private, no-store').send(svg);
  }),
);

const profileSchema = z.object({
  displayName: z.string().trim().min(1, '請填寫選手名稱').max(24, '選手名稱最多 24 字'),
  bio: z.string().trim().max(120, '自我介紹最多 120 字').default(''),
  instagram: z
    .string()
    .trim()
    .max(30)
    .regex(/^[A-Za-z0-9._]*$/, 'Instagram 帳號只能包含英數、底線與句點')
    .default(''),
  lineCommunity: z.string().trim().max(40, 'LINE 社群名稱最多 40 字').default(''),
});

membersRouter.patch(
  '/me',
  handle(async (req, res) => {
    const member = requireMember(req);
    const body = parse(profileSchema, req.body);
    const { updated, notices } = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(users)
        .set({ ...body, profileCompletedAt: member.profileCompletedAt ?? new Date() })
        .where(eq(users.id, member.id))
        .returning();
      // 第一次填完選手資料就是完成註冊：自動發註冊任務的點數並通知
      if (member.profileCompletedAt) return { updated: row!, notices: [] };
      const notices = signupNotices(await grantSignupMissions(tx, member.id));
      if (notices.length === 0) return { updated: row!, notices };
      await createNotifications(tx, notices);
      const [fresh] = await tx.select().from(users).where(eq(users.id, member.id));
      return { updated: fresh!, notices };
    });
    await sendPush(notices);
    res.json(await toMember(updated));
  }),
);

membersRouter.post(
  '/me/avatar',
  upload.single('avatar'),
  handle(async (req, res) => {
    const member = requireMember(req);
    const file = req.file;
    if (!file) throw badRequest('請選擇圖片');
    const [updated] = await db.update(users).set({ avatarPath: file.filename }).where(eq(users.id, member.id)).returning();
    if (member.avatarPath) await unlink(path.join(env.uploadDir, member.avatarPath)).catch(() => {});
    res.json(await toMember(updated!));
  }),
);

membersRouter.delete(
  '/me/avatar',
  handle(async (req, res) => {
    const member = requireMember(req);
    const [updated] = await db.update(users).set({ avatarPath: null }).where(eq(users.id, member.id)).returning();
    if (member.avatarPath) await unlink(path.join(env.uploadDir, member.avatarPath)).catch(() => {});
    res.json(await toMember(updated!));
  }),
);

/** 申請加入戰隊，等隊長審核；已有申請時改申請這一隊 */
membersRouter.put(
  '/me/team-request',
  handle(async (req, res) => {
    const member = requireMember(req);
    const body = parse(z.object({ teamId: z.number().int().positive() }), req.body);
    await requestToJoin(member.id, body.teamId);
    res.json(await toMember(member));
  }),
);

membersRouter.delete(
  '/me/team-request',
  handle(async (req, res) => {
    const member = requireMember(req);
    await cancelRequest(member.id);
    res.json(await toMember(member));
  }),
);

/** 自己建立戰隊，建立者成為隊長 */
membersRouter.post(
  '/me/team',
  handle(async (req, res) => {
    const member = requireMember(req);
    const body = parse(z.object({ name: z.string().trim().min(1, '請填寫戰隊名稱').max(TEAM_NAME_MAX) }), req.body);
    const teamId = await createOwnTeam(member.id, body.name);
    res.status(201).json(await toMember({ ...member, teamId }));
  }),
);

/** 自己退出戰隊；已結算的積分留在原戰隊 */
membersRouter.delete(
  '/me/team',
  handle(async (req, res) => {
    const member = requireMember(req);
    await leaveTeam(member.id);
    res.json(await toMember({ ...member, teamId: null }));
  }),
);

membersRouter.put(
  '/me/title',
  handle(async (req, res) => {
    const member = requireMember(req);
    const body = parse(z.object({ titleId: z.string().max(80).nullable(), slot: z.enum(['achievement', 'decoration']).optional() }), req.body);
    res.json(await toMember(await equipTitle(member.id, body.titleId, body.slot)));
  }),
);

membersRouter.put('/me/title-frame', handle(async (req, res) => {
  const member = requireMember(req);
  const { titleId } = parse(z.object({ titleId: z.string().max(80).nullable() }).strict(), req.body);
  res.json(await toMember(await equipTitleFrame(member.id, titleId)));
}));

membersRouter.put('/me/avatar-frame', handle(async (req, res) => {
  const member = requireMember(req);
  const { frameId } = parse(z.object({ frameId: z.string().max(80).nullable() }).strict(), req.body);
  res.json(await toMember(await equipAvatarFrame(member.id, frameId)));
}));

membersRouter.put('/me/ranking-bar', handle(async (req, res) => {
  const member = requireMember(req);
  const { barId } = parse(z.object({ barId: z.string().max(80).nullable() }).strict(), req.body);
  res.json(await toMember(await equipRankingBar(member.id, barId)));
}));

membersRouter.put('/me/ranking-bar-carousel', handle(async (req, res) => {
  const member = requireMember(req);
  const { barIds } = parse(z.object({ barIds: z.array(z.string().max(80)).max(100) }).strict(), req.body);
  res.json(await toMember(await setRankingBarCarousel(member.id, barIds)));
}));

membersRouter.put(
  '/me/frame',
  handle(async (req, res) => {
    const member = requireMember(req);
    const body = parse(z.object({ teamFrame: z.boolean() }), req.body);
    res.json(await toMember(await setTeamFrame(member.id, body.teamFrame)));
  }),
);

membersRouter.get(
  '/me/qr',
  handle(async (req, res) => {
    const member = requireMember(req);
    const svg = await QRCode.toString(checkInCode(member.id), { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
    res.type('image/svg+xml').set('cache-control', 'private, no-store').send(svg);
  }),
);

membersRouter.get(
  '/me/entries',
  handle(async (req, res) => {
    const member = requireMember(req);
    const mine = await db
      .select({ entry: entries, event: events })
      .from(entries)
      .innerJoin(events, eq(entries.eventId, events.id))
      .where(eq(entries.userId, member.id))
      .orderBy(desc(events.startsAt));
    const eventIds = mine.map((m) => m.event.id);
    const all = eventIds.length ? await db.select().from(entries).where(inArray(entries.eventId, eventIds)) : [];
    const result: MemberEntry[] = mine.map(({ entry, event }) => ({
      id: entry.id,
      eventId: event.id,
      eventName: event.name,
      venueId: event.venueId,
      startsAt: event.startsAt.toISOString(),
      eventState: event.state,
      life: entry.life,
      status: entry.status,
      waitlistPosition: waitlistPosition(all.filter((e) => e.eventId === event.id).map(toEntryState), entry.id),
      checkedIn: entry.checkedInAt !== null,
      finalRank: entry.finalRank,
    }));
    res.json(result);
  }),
);

membersRouter.post(
  '/events/:id/entries',
  handle(async (req, res) => {
    const member = requireMember(req);
    const eventId = idParam(req);
    await register(eventId, member.id);
    res.status(201).json(await getEventDetail(eventId, member.id));
  }),
);

membersRouter.post(
  '/entries/:id/cancel',
  handle(async (req, res) => {
    const member = requireMember(req);
    const entryId = idParam(req);
    const [entry] = await db.select().from(entries).where(eq(entries.id, entryId));
    if (!entry) throw notFound('找不到這筆報名');
    await cancelEntry(entryId, { userId: member.id });
    res.json(await getEventDetail(entry.eventId, member.id));
  }),
);

membersRouter.get(
  '/me/team',
  handle(async (req, res) => {
    const member = requireMember(req);
    const roster = await teamRoster(member);
    if (!roster) throw notFound('目前沒有戰隊');
    res.json(roster);
  }),
);

/** 隊長與副隊長都可以改戰隊介紹與圖像 */
async function captainTeam(userId: number) {
  return (await managedTeam(db, userId)).team;
}

membersRouter.patch(
  '/captain/team',
  handle(async (req, res) => {
    const member = requireMember(req);
    const team = await captainTeam(member.id);
    const body = parse(
      z.object({
        description: z.string().trim().max(200, '戰隊介紹最多 200 字').optional(),
        recruiting: z.boolean().optional(),
        recruitMessage: z.string().trim().max(RECRUIT_MESSAGE_MAX, `招募標語最多 ${RECRUIT_MESSAGE_MAX} 字`).optional(),
        memberLimit: z.number().int().min(1, '人數上限至少 1 人').max(200).nullable().optional(),
      }),
      req.body,
    );
    if (Object.values(body).some((v) => v !== undefined)) await db.update(teams).set(body).where(eq(teams.id, team.id));
    res.json(await rosterOf(member));
  }),
);

/* ---------- 戰隊公告：隊長與副隊長管理，隊員在戰隊頁看得到 ---------- */

membersRouter.post(
  '/captain/team/announcements',
  handle(async (req, res) => {
    const member = requireMember(req);
    const body = parse(
      z.object({
        body: z.string().trim().min(1, '請輸入公告內容').max(TEAM_ANNOUNCEMENT_MAX, `公告最多 ${TEAM_ANNOUNCEMENT_MAX} 字`),
        pinned: z.boolean().default(false),
      }),
      req.body,
    );
    await postAnnouncement(member.id, body.body, body.pinned);
    res.status(201).json(await rosterOf(member));
  }),
);

membersRouter.patch(
  '/captain/team/announcements/:id',
  handle(async (req, res) => {
    const member = requireMember(req);
    const body = parse(z.object({ pinned: z.boolean() }), req.body);
    await setAnnouncementPinned(member.id, idParam(req), body.pinned);
    res.json(await rosterOf(member));
  }),
);

membersRouter.delete(
  '/captain/team/announcements/:id',
  handle(async (req, res) => {
    const member = requireMember(req);
    await deleteAnnouncement(member.id, idParam(req));
    res.json(await rosterOf(member));
  }),
);

async function rosterOf(member: Parameters<typeof teamRoster>[0]) {
  const roster = await teamRoster(member);
  if (!roster) throw notFound('目前沒有戰隊');
  return roster;
}

membersRouter.post(
  '/captain/team/requests/:id/approve',
  handle(async (req, res) => {
    const member = requireMember(req);
    await approveRequest(member.id, idParam(req));
    res.json(await rosterOf(member));
  }),
);

membersRouter.post(
  '/captain/team/requests/:id/reject',
  handle(async (req, res) => {
    const member = requireMember(req);
    await rejectRequest(member.id, idParam(req));
    res.json(await rosterOf(member));
  }),
);

membersRouter.delete(
  '/captain/team/members/:id',
  handle(async (req, res) => {
    const member = requireMember(req);
    await removeMember(member.id, idParam(req));
    res.json(await rosterOf(member));
  }),
);

/** 隊長指定或取消副隊長，每支戰隊最多 2 位 */
membersRouter.put(
  '/captain/team/vice-captains/:id',
  handle(async (req, res) => {
    const member = requireMember(req);
    const body = parse(z.object({ viceCaptain: z.boolean() }), req.body);
    await captainSetViceCaptain(member.id, idParam(req), body.viceCaptain);
    res.json(await rosterOf(member));
  }),
);

/** 把隊長交給其他隊員；交出後自己變成一般隊員 */
membersRouter.put(
  '/captain/team/captain',
  handle(async (req, res) => {
    const member = requireMember(req);
    const body = parse(z.object({ userId: z.number().int().positive() }), req.body);
    await transferCaptain(member.id, body.userId);
    res.json(await toMember(member));
  }),
);

membersRouter.post(
  '/captain/team/logo',
  upload.single('logo'),
  handle(async (req, res) => {
    const member = requireMember(req);
    const file = req.file;
    if (!file) throw badRequest('請選擇圖片');
    const team = await captainTeam(member.id).catch(async (err) => {
      await unlink(file.path).catch(() => {});
      throw err;
    });
    await db.update(teams).set({ logoPath: file.filename }).where(eq(teams.id, team.id));
    if (team.logoPath) await unlink(path.join(env.uploadDir, team.logoPath)).catch(() => {});
    res.json(await toMember(member));
  }),
);

membersRouter.get(
  '/notifications',
  handle(async (req, res) => {
    const member = requireMember(req);
    const rows = await db.select().from(notifications).where(eq(notifications.userId, member.id)).orderBy(desc(notifications.createdAt)).limit(30);
    const result: Notification[] = rows.map((n) => ({
      id: n.id,
      title: n.title,
      body: n.body,
      eventId: n.eventId,
      readAt: n.readAt?.toISOString() ?? null,
      createdAt: n.createdAt.toISOString(),
    }));
    res.json(result);
  }),
);

membersRouter.post(
  '/notifications/read',
  handle(async (req, res) => {
    const member = requireMember(req);
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.userId, member.id), isNull(notifications.readAt)));
    res.json({ ok: true });
  }),
);

/* ---------- 點數商城 ---------- */

membersRouter.get(
  '/shop',
  handle(async (req, res) => {
    res.json(await shopOverview(req.member?.id ?? null));
  }),
);

membersRouter.post(
  '/shop/redeem',
  handle(async (req, res) => {
    const member = requireMember(req);
    const body = parse(z.object({ productId: z.number().int().positive() }), req.body);
    res.status(201).json(await redeem(member.id, body.productId));
  }),
);

/* 館主挑戰：自己的進度與逐筆紀錄 */
membersRouter.get(
  '/me/challenges',
  handle(async (req, res) => {
    const member = requireMember(req);
    res.set('cache-control', 'private, no-store').json(await listChallenges(member.id));
  }),
);

membersRouter.get(
  '/me/challenges/:id',
  handle(async (req, res) => {
    const member = requireMember(req);
    res.set('cache-control', 'private, no-store').json(await challengeLog(idParam(req), member.id));
  }),
);

/* 簽到表：當月有消費紀錄的日子與可領的獎勵 */
const stampMonthParam = z.string().regex(/^\d{4}-\d{2}$/, '月份格式不正確');

membersRouter.get(
  '/me/stamp-card',
  handle(async (req, res) => {
    const member = requireMember(req);
    await requireFeature('stampCard');
    const { month } = parse(z.object({ month: stampMonthParam.optional() }), req.query);
    res.set('cache-control', 'private, no-store').json(await stampCard(member.id, month ?? null));
  }),
);

membersRouter.post(
  '/me/stamp-card/claim',
  handle(async (req, res) => {
    const member = requireMember(req);
    await requireFeature('stampCard');
    const body = parse(z.object({ month: stampMonthParam, tierId: z.number().int().positive() }), req.body);
    res.status(201).json(await claimStampTier(member.id, body.month, body.tierId));
  }),
);

/* 下注：沒登入也看得到賠率；小孩帳號、工作人員等限制由 placeBet 檢查 */
membersRouter.get(
  '/events/:id/bets',
  handle(async (req, res) => {
    res.set('cache-control', 'private, no-store').json(await eventBets(idParam(req), req.member?.id ?? null));
  }),
);

membersRouter.post(
  '/events/:id/bets',
  handle(async (req, res) => {
    const member = requireMember(req);
    const body = parse(
      z.object({
        matchId: z.number().int().positive(),
        entryId: z.number().int().positive(),
        amount: z.number().int('投入點數必須是整數').min(1, '至少投入 1 點').max(10000),
        adult: z.boolean().default(false),
      }),
      req.body,
    );
    res.status(201).json(await placeBet(member.id, idParam(req), body));
  }),
);

membersRouter.post(
  '/events/:id/podium-bets',
  handle(async (req, res) => {
    const member = requireMember(req);
    const body = parse(
      z.object({
        userId: z.number().int().positive(),
        amount: z.number().int('投入點數必須是整數').min(1, '至少投入 1 點').max(10000),
        adult: z.boolean().default(false),
      }),
      req.body,
    );
    res.status(201).json(await placePodiumBet(member.id, idParam(req), body));
  }),
);

membersRouter.get(
  '/vouchers',
  handle(async (req, res) => {
    const member = requireMember(req);
    res.json(await memberVouchers(member.id));
  }),
);

membersRouter.get(
  '/redemptions/:id/qr',
  handle(async (req, res) => {
    const member = requireMember(req);
    const r = await memberRedemption(member.id, idParam(req));
    if (r.status !== 'pending') throw notFound('這張兌換單已經不需要領取碼');
    const svg = await QRCode.toString(redemptionCode(r.id), { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
    res.type('image/svg+xml').set('cache-control', 'private, no-store').send(svg);
  }),
);

const claimFailures = new Map<number, { count: number; until: number }>();
const MAX_CLAIM_FAILURES = 10;
const CLAIM_LOCKOUT_MS = 10 * 60 * 1000;

/** 測試重建資料庫後會員 id 會重複使用 */
export function resetClaimFailures() {
  claimFailures.clear();
}

membersRouter.post(
  '/missions/claim',
  handle(async (req, res) => {
    const member = requireMember(req);
    const body = parse(z.object({ code: z.string().trim().min(1).max(500) }), req.body);
    const record = claimFailures.get(member.id);
    if (record && record.count >= MAX_CLAIM_FAILURES && record.until > Date.now()) {
      throw new HttpError(429, '嘗試次數過多，請 10 分鐘後再試');
    }
    try {
      const result = await claimQrMission(member.id, body.code);
      claimFailures.delete(member.id);
      res.json(result);
    } catch (err) {
      if (err instanceof HttpError && err.status === 400) {
        claimFailures.set(member.id, { count: (record && record.until > Date.now() ? record.count : 0) + 1, until: Date.now() + CLAIM_LOCKOUT_MS });
      }
      throw err;
    }
  }),
);

membersRouter.get(
  '/points/ledger',
  handle(async (req, res) => {
    const member = requireMember(req);
    const q = parse(z.object({ page: z.coerce.number().int().positive().default(1) }), req.query);
    res.json(await memberLedger(member.id, q.page));
  }),
);

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});

membersRouter.post(
  '/push/subscriptions',
  handle(async (req, res) => {
    // 推播綁在裝置上，跟著實際登入的家長；小孩的通知會一併推給家長
    const member = requireAccount(req);
    const sub = parse(subscriptionSchema, req.body);
    await db
      .insert(pushSubscriptions)
      .values({ userId: member.id, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId: member.id, p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
    res.status(201).json({ ok: true });
  }),
);

membersRouter.post(
  '/push/unsubscribe',
  handle(async (req, res) => {
    const member = requireAccount(req);
    const body = parse(z.object({ endpoint: z.string().max(1000) }), req.body);
    await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, member.id), eq(pushSubscriptions.endpoint, body.endpoint)));
    res.json({ ok: true });
  }),
);

/* ---------- 團體賽：選手自己組隊（開賽前） ---------- */

membersRouter.post(
  '/events/:id/squads',
  handle(async (req, res) => {
    const member = requireMember(req);
    const eventId = idParam(req);
    const body = parse(z.object({ name: z.string().max(30, '隊名最多 30 個字') }), req.body);
    await memberCreateSquad(eventId, member.id, body.name);
    res.status(201).json(await getEventDetail(eventId, member.id));
  }),
);

membersRouter.post(
  '/events/:id/squads/join',
  handle(async (req, res) => {
    const member = requireMember(req);
    const eventId = idParam(req);
    const body = parse(z.object({ code: z.string().trim().min(1, '請輸入隊伍代碼').max(20) }), req.body);
    await memberJoinSquad(eventId, member.id, body.code);
    res.json(await getEventDetail(eventId, member.id));
  }),
);

membersRouter.post(
  '/events/:id/squads/leave',
  handle(async (req, res) => {
    const member = requireMember(req);
    const eventId = idParam(req);
    await memberLeaveSquad(eventId, member.id);
    res.json(await getEventDetail(eventId, member.id));
  }),
);

membersRouter.post(
  '/events/:id/squads/remove',
  handle(async (req, res) => {
    const member = requireMember(req);
    const eventId = idParam(req);
    const body = parse(z.object({ entryId: z.number().int().positive() }), req.body);
    await memberRemoveFromSquad(eventId, member.id, body.entryId);
    res.json(await getEventDetail(eventId, member.id));
  }),
);

membersRouter.post(
  '/events/:id/squads/code',
  handle(async (req, res) => {
    const member = requireMember(req);
    const eventId = idParam(req);
    await memberRegenerateCode(eventId, member.id);
    res.json(await getEventDetail(eventId, member.id));
  }),
);

membersRouter.post(
  '/events/:id/squads/rebuy',
  handle(async (req, res) => {
    const member = requireMember(req);
    const eventId = idParam(req);
    await memberRebuySquad(eventId, member.id);
    res.status(201).json(await getEventDetail(eventId, member.id));
  }),
);
