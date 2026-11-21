import { MAX_CHILDREN, type Household, type HouseholdProfile } from '@funplanet/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { MemberUser } from '../auth/session.js';
import { db } from '../db/client.js';
import { guardianships, users } from '../db/schema.js';
import { forbidden } from '../http.js';
import { avatarOf, insertMember } from './members.js';

function toProfile(user: MemberUser, self: boolean): HouseholdProfile {
  return {
    id: user.id,
    memberNo: user.memberNo,
    displayName: user.displayName,
    avatarUrl: avatarOf(user),
    self,
    profileComplete: user.profileCompletedAt !== null,
    pointBalance: user.pointBalance,
  };
}

async function children(guardianUserId: number): Promise<MemberUser[]> {
  const rows = await db
    .select({ child: users })
    .from(guardianships)
    .innerJoin(users, eq(guardianships.childUserId, users.id))
    .where(and(eq(guardianships.guardianUserId, guardianUserId), isNull(guardianships.revokedAt)))
    .orderBy(asc(guardianships.createdAt), asc(guardianships.id));
  return rows.map((r) => r.child);
}

/** 小孩帳號本身不能再管理別人 */
async function isManaged(userId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: guardianships.id })
    .from(guardianships)
    .where(and(eq(guardianships.childUserId, userId), isNull(guardianships.revokedAt)))
    .limit(1);
  return row !== undefined;
}

export async function household(account: MemberUser, acting: MemberUser): Promise<Household> {
  const kids = await children(account.id);
  const managed = await isManaged(account.id);
  return {
    accountId: account.id,
    actingUserId: acting.id,
    profiles: [toProfile(account, true), ...kids.map((k) => toProfile(k, false))],
    childSlots: managed ? 0 : Math.max(0, MAX_CHILDREN - kids.length),
  };
}

/** 家長建立一個小孩帳號；小孩沒有自己的登入，名稱填好就能報名 */
export async function createChild(account: MemberUser, displayName: string): Promise<MemberUser> {
  if (await isManaged(account.id)) throw forbidden('小孩帳號不能再建立小孩帳號');
  return db.transaction(async (tx) => {
    // 鎖住家長這一列，避免同時送出時超過上限
    await tx.select({ id: users.id }).from(users).where(eq(users.id, account.id)).for('update');
    const [row] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(guardianships)
      .where(and(eq(guardianships.guardianUserId, account.id), isNull(guardianships.revokedAt)));
    if (row!.count >= MAX_CHILDREN) throw forbidden(`一個帳號最多管理 ${MAX_CHILDREN} 位小孩`);
    const child = await insertMember(tx, { displayName, profileCompletedAt: new Date() });
    await tx.insert(guardianships).values({ guardianUserId: account.id, childUserId: child.id, role: 'owner' });
    return child;
  });
}

/** 每位小孩對應到仍在管理他的家長；推播會同時送到家長的裝置 */
export async function guardiansOf(childIds: number[]): Promise<Map<number, number[]>> {
  const map = new Map<number, number[]>();
  if (childIds.length === 0) return map;
  const rows = await db
    .select({ child: guardianships.childUserId, guardian: guardianships.guardianUserId })
    .from(guardianships)
    .where(and(inArray(guardianships.childUserId, childIds), isNull(guardianships.revokedAt)));
  for (const r of rows) map.set(r.child, [...(map.get(r.child) ?? []), r.guardian]);
  return map;
}
