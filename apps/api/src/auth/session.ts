import type { StaffRole } from '@funplanet/shared';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../db/client.js';
import { sessions, staffAccounts, users } from '../db/schema.js';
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
      member?: MemberUser;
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
      const [row] = await db
        .select({ user: users })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(and(eq(sessions.id, sha256(memberToken)), eq(sessions.kind, 'member'), gt(sessions.expiresAt, new Date())));
      if (row) req.member = row.user;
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
