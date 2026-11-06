import type { Member } from '@funplanet/shared';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { oauthAccounts, teams, users } from '../db/schema.js';
import type { MemberUser } from '../auth/session.js';
import { toTeamSummary } from './config.js';

export function formatMemberNo(id: number): string {
  return `FP${String(id).padStart(5, '0')}`;
}

export async function toMember(user: MemberUser): Promise<Member> {
  const team = user.teamId ? (await db.select().from(teams).where(eq(teams.id, user.teamId)))[0] ?? null : null;
  return {
    id: user.id,
    memberNo: user.memberNo,
    displayName: user.displayName,
    email: user.email,
    avatarUrl: user.avatarUrl,
    bio: user.bio,
    instagram: user.instagram,
    team: team ? toTeamSummary(team) : null,
    isCaptain: team?.captainUserId === user.id,
    profileComplete: user.profileCompletedAt !== null,
  };
}

export interface ExternalProfile {
  provider: 'google' | 'dev';
  subject: string;
  name: string;
  email: string | null;
  picture: string | null;
}

/** 依第三方身分找到會員；第一次登入時建立會員並配發會員編號 */
export async function findOrCreateMember(profile: ExternalProfile): Promise<MemberUser> {
  return db.transaction(async (tx) => {
    const [linked] = await tx
      .select({ user: users })
      .from(oauthAccounts)
      .innerJoin(users, eq(oauthAccounts.userId, users.id))
      .where(and(eq(oauthAccounts.provider, profile.provider), eq(oauthAccounts.subject, profile.subject)));
    if (linked) {
      if (profile.picture && linked.user.avatarUrl !== profile.picture) {
        const [updated] = await tx.update(users).set({ avatarUrl: profile.picture }).where(eq(users.id, linked.user.id)).returning();
        return updated!;
      }
      return linked.user;
    }

    const [{ next }] = (await tx.execute<{ next: number }>(sql`select nextval(pg_get_serial_sequence('users', 'id'))::int as next`)).rows as [
      { next: number },
    ];
    const [created] = await tx
      .insert(users)
      .values({
        id: next,
        memberNo: formatMemberNo(next),
        displayName: profile.name.slice(0, 40),
        email: profile.email,
        avatarUrl: profile.picture,
      })
      .returning();
    await tx.insert(oauthAccounts).values({ provider: profile.provider, subject: profile.subject, userId: created!.id });
    return created!;
  });
}
