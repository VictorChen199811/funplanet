import { canCheckInPlayers, isOwnerAccount, type StaffRole } from '@funplanet/shared';
import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../db/client.js';
import { guardianships, sessions, staffAccounts, users } from '../db/schema.js';
import { env } from '../env.js';
import { forbidden, unauthorized } from '../http.js';
import { randomToken, sha256 } from './crypto.js';

export const MEMBER_COOKIE = 'fp_member';
export const STAFF_COOKIE = 'fp_staff';
/** 站長以會員角度檢視前台；和會員登入分開，不會覆蓋站長自己的會員登入 */
export const VIEW_COOKIE = 'fp_view';
/** 站長以其他工作人員身分唯讀檢視後台；和站長自己的後台登入分開 */
export const STAFF_VIEW_COOKIE = 'fp_staff_view';

const MEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const STAFF_TTL_MS = 14 * 60 * 60 * 1000;
export const VIEW_TTL_MS = 30 * 60 * 1000;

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
      /** 有效的會員角度檢視；此時 member 與 account 都是被檢視的會員，只能讀取 */
      viewAs?: { sessionId: string; staff: StaffUser; user: MemberUser; expiresAt: Date };
      /** 帶著檢視 cookie，但檢視已經失效 */
      viewEnded?: boolean;
      /** 有效的後台身分檢視；此時 staff 是被檢視的帳號，owner 是站長本人，只能讀取 */
      staffView?: { sessionId: string; owner: StaffUser; target: StaffUser; expiresAt: Date };
      /** 帶著後台身分檢視 cookie，但檢視已經失效 */
      staffViewEnded?: boolean;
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

export function clearViewCookie(res: Response) {
  res.clearCookie(VIEW_COOKIE, { path: '/' });
}

/** 開始以會員角度檢視；同一位站長一次只有一個檢視，30 分鐘後失效 */
export async function startView(res: Response, staffId: number, userId: number): Promise<Date> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + VIEW_TTL_MS);
  await endViews(staffId);
  await db.insert(sessions).values({ id: sha256(token), kind: 'view', userId, staffId, expiresAt });
  // cookie 留得比檢視久：失效後的寫入才認得出來自檢視中的頁面，不會落到站長自己的會員帳號
  res.cookie(VIEW_COOKIE, token, cookieOptions(STAFF_TTL_MS));
  return expiresAt;
}

export async function endViews(staffId: number) {
  await db.delete(sessions).where(and(eq(sessions.staffId, staffId), eq(sessions.kind, 'view')));
}

export function clearStaffViewCookie(res: Response) {
  res.clearCookie(STAFF_VIEW_COOKIE, { path: '/' });
}

/** 開始以其他工作人員身分檢視後台；同一位站長一次只有一個，30 分鐘後失效 */
export async function startStaffView(res: Response, ownerId: number, targetId: number): Promise<Date> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + VIEW_TTL_MS);
  await endStaffViews(ownerId);
  await db.insert(sessions).values({ id: sha256(token), kind: 'staff_view', staffId: ownerId, viewStaffId: targetId, expiresAt });
  // cookie 留得比檢視久：失效後的寫入才認得出來自檢視中的頁面，不會以站長本人的身分送出
  res.cookie(STAFF_VIEW_COOKIE, token, cookieOptions(STAFF_TTL_MS));
  return expiresAt;
}

export async function endStaffViews(ownerId: number) {
  await db.delete(sessions).where(and(eq(sessions.staffId, ownerId), eq(sessions.kind, 'staff_view')));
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
    const viewToken = req.cookies?.[VIEW_COOKIE];
    if (typeof viewToken === 'string') await loadView(req, sha256(viewToken));
    // 會員角度檢視以站長本人判斷，所以後台身分檢視放在最後才換掉 req.staff
    const staffViewToken = req.cookies?.[STAFF_VIEW_COOKIE];
    if (typeof staffViewToken === 'string') await loadStaffView(req, sha256(staffViewToken));
    next();
  } catch (err) {
    next(err);
  }
}

/** 檢視必須搭配同一個瀏覽器裡、同一位站長仍有效的後台登入 */
async function loadView(req: Request, sessionId: string) {
  const staff = req.staff;
  const [row] =
    staff && isOwner(staff)
      ? await db
          .select({ user: users, expiresAt: sessions.expiresAt })
          .from(sessions)
          .innerJoin(users, eq(sessions.userId, users.id))
          .where(and(eq(sessions.id, sessionId), eq(sessions.kind, 'view'), eq(sessions.staffId, staff.id), gt(sessions.expiresAt, new Date())))
      : [];
  if (!staff || !row) {
    req.viewEnded = true;
    return;
  }
  req.viewAs = { sessionId, staff, user: row.user, expiresAt: row.expiresAt };
  req.account = row.user;
  req.member = row.user;
  req.memberSessionId = undefined;
}

/** 後台身分檢視必須搭配同一個瀏覽器裡、同一位站長仍有效的後台登入；被檢視的帳號停用或刪除就結束 */
async function loadStaffView(req: Request, sessionId: string) {
  const owner = req.staff;
  const [row] =
    owner && isOwner(owner)
      ? await db
          .select({ target: staffAccounts, expiresAt: sessions.expiresAt })
          .from(sessions)
          .innerJoin(staffAccounts, eq(sessions.viewStaffId, staffAccounts.id))
          .where(
            and(
              eq(sessions.id, sessionId),
              eq(sessions.kind, 'staff_view'),
              eq(sessions.staffId, owner.id),
              gt(sessions.expiresAt, new Date()),
              isNull(staffAccounts.deletedAt),
            ),
          )
      : [];
  if (!owner || !row || !canBeViewed(row.target)) {
    req.staffViewEnded = true;
    return;
  }
  req.staffView = { sessionId, owner, target: row.target, expiresAt: row.expiresAt };
  req.staff = row.target;
}

/** 可以被站長檢視的帳號：啟用中、已設定密碼，而且不是站長本人 */
export const canBeViewed = (target: StaffUser) => target.active && !target.mustChangePassword && !isOwnerAccount(target) && target.deletedAt === null;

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

// 館主最低：預設的 requireStaff(req) 是裁判以上，所以館主只進得了明確開放給 'keeper' 的端點
const ROLE_RANK: Record<StaffRole, number> = { keeper: 0, referee: 1, staff: 2, admin: 3 };

export function requireStaff(req: Request, minimum: StaffRole = 'referee'): StaffUser {
  const staff = req.staff;
  if (!staff) throw unauthorized('請先登入工作人員帳號');
  if (staff.mustChangePassword) throw forbidden('請先設定新密碼');
  if (ROLE_RANK[staff.role] < ROLE_RANK[minimum]) throw forbidden();
  return staff;
}

/** 幫選手報到、取消報到：裁判要管理員開放才可以 */
export function requireCheckIn(req: Request): StaffUser {
  const staff = requireStaff(req, 'referee');
  if (!canCheckInPlayers(staff)) throw forbidden('這個裁判帳號沒有幫選手報到的權限，請洽管理員開放');
  return staff;
}

const isOwner = (staff: StaffUser) => isOwnerAccount(staff) && staff.active && !staff.mustChangePassword;

/** 只有站長帳號（admin）；其他管理員也不行。檢視其他身分時以被檢視的帳號判斷，所以也不行 */
export function requireOwner(req: Request): StaffUser {
  const staff = requireStaff(req, 'admin');
  if (!isOwner(staff)) throw forbidden('只有站長帳號可以使用這個功能');
  return staff;
}

export async function purgeExpiredSessions() {
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
}
