import type { StaffRole } from '@funplanet/shared';
import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../db/client.js';
import { guardianships, sessions, staffAccounts, users } from '../db/schema.js';
import { env } from '../env.js';
import { forbidden, unauthorized } from '../http.js';
import { randomToken, sha256 } from './crypto.js';

export const MEMBER_COOKIE = 'fp_member';
export const STAFF_COOKIE = 'fp_staff';

const MEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const STAFF_TTL_MS = 14 * 60 * 60 * 1000;

export type MemberUser = typeof users.$inferSelect;
export type StaffUser = typeof staffAccounts.$inferSelect;

declare global {
  namespace Express {
    interface Request {
      /** 目前操作的選手；家長切換到小孩時是小孩 */
      member?: MemberUser;
      /** 實際登入的會員；沒有切換身分時和 member 相同 */
      account?: MemberUser;
      memberSessionId?: string;
      staff?: StaffUser;
    }
  }
}

function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: env.isProduction,
    path: '/',
    maxAge,
  };
}

export async function startSession(res: Response, kind: 'member' | 'staff', id: number) {
  const token = randomToken();
  const ttl = kind === 'member' ? MEMBER_TTL_MS : STAFF_TTL_MS;
  await db.insert(sessions).values({
    id: sha256(token),
    kind,
    userId: kind === 'member' ? id : null,
    staffId: kind === 'staff' ? id : null,
    expiresAt: new Date(Date.now() + ttl),
  });
  res.cookie(kind === 'member' ? MEMBER_COOKIE : STAFF_COOKIE, token, cookieOptions(ttl));
}

export async function endSession(req: Request, res: Response, kind: 'member' | 'staff') {
  const name = kind === 'member' ? MEMBER_COOKIE : STAFF_COOKIE;
  const token = req.cookies?.[name];
  if (typeof token === 'string') await db.delete(sessions).where(eq(sessions.id, sha256(token)));
  res.clearCookie(name, { path: '/' });
}

export async function endStaffSessions(staffId: number) {
  await db.delete(sessions).where(eq(sessions.staffId, staffId));
}

/** 讀取兩種 cookie；沒有登入時不擋，交給各路由決定 */
export async function loadSessions(req: Request, _res: Response, next: NextFunction) {
  try {
    const memberToken = req.cookies?.[MEMBER_COOKIE];
    if (typeof memberToken === 'string') {
      const sessionId = sha256(memberToken);
      const [row] = await db
        .select({ user: users, actingUserId: sessions.actingUserId })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(and(eq(sessions.id, sessionId), eq(sessions.kind, 'member'), gt(sessions.expiresAt, new Date())));
      if (row) {
        req.account = row.user;
        req.member = row.user;
        req.memberSessionId = sessionId;
        if (row.actingUserId !== null) {
          const child = await managedChild(row.user.id, row.actingUserId);
          // 家長關係被解除時回到自己的身分
          if (child) req.member = child;
          else await db.update(sessions).set({ actingUserId: null }).where(eq(sessions.id, sessionId));
        }
      }
    }
    const staffToken = req.cookies?.[STAFF_COOKIE];
    if (typeof staffToken === 'string') {
      const [row] = await db
        .select({ staff: staffAccounts })
        .from(sessions)
        .innerJoin(staffAccounts, eq(sessions.staffId, staffAccounts.id))
        .where(and(eq(sessions.id, sha256(staffToken)), eq(sessions.kind, 'staff'), gt(sessions.expiresAt, new Date())));
      if (row?.staff.active) req.staff = row.staff;
    }
    next();
  } catch (err) {
    next(err);
  }
}

/** 家長仍在管理這位小孩時回傳小孩的資料 */
export async function managedChild(guardianUserId: number, childUserId: number): Promise<MemberUser | null> {
  const [row] = await db
    .select({ child: users })
    .from(guardianships)
    .innerJoin(users, eq(guardianships.childUserId, users.id))
    .where(and(eq(guardianships.guardianUserId, guardianUserId), eq(guardianships.childUserId, childUserId), isNull(guardianships.revokedAt)));
  return row?.child ?? null;
}

/** 切換這個 session 操作的選手；null 表示回到自己 */
export async function setActingUser(req: Request, userId: number | null) {
  if (!req.memberSessionId) throw unauthorized('請先使用 Google 登入');
  await db.update(sessions).set({ actingUserId: userId }).where(eq(sessions.id, req.memberSessionId));
}

/** 實際登入的會員（家長），不受切換身分影響 */
export function requireAccount(req: Request): MemberUser {
  if (!req.account) throw unauthorized('請先使用 Google 登入');
  return req.account;
}

export function requireMember(req: Request): MemberUser {
  if (!req.member) throw unauthorized('請先使用 Google 登入');
  return req.member;
}

const ROLE_RANK: Record<StaffRole, number> = { referee: 1, staff: 2, admin: 3 };

export function requireStaff(req: Request, minimum: StaffRole = 'referee'): StaffUser {
  const staff = req.staff;
  if (!staff) throw unauthorized('請先登入工作人員帳號');
  if (staff.mustChangePassword) throw forbidden('請先設定新密碼');
  if (ROLE_RANK[staff.role] < ROLE_RANK[minimum]) throw forbidden();
  return staff;
}

export async function purgeExpiredSessions() {
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
}
