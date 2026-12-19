import { ownedAvatarFrames } from './avatarFrames.js';
import { ownedCustomTitles } from './customTitles.js';
import { ownedRankingBars, rankingBarCarousel } from './rankingBars.js';
import { missionOpen } from '@funplanet/domain';
import type { Member, MyTeam } from '@funplanet/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { entries, events, missions, oauthAccounts, pointLedger, teams, users } from '../db/schema.js';
import type { MemberUser } from '../auth/session.js';
import { currentSeason, logoUrl, toTeamSummary } from './config.js';
import { availableTeamFrameRank } from './teamFrames.js';
import { equippedTitles, wornOf } from './titles.js';
import { myTeamRequest, pendingRequests } from './teamMembership.js';
import { teamAnnouncementsOf, toRecruit } from './teamGuild.js';

export function formatMemberNo(id: number): string {
  return `FP${String(id).padStart(5, '0')}`;
}

export function avatarOf(user: { avatarPath: string | null; avatarUrl: string | null }): string | null {
  return logoUrl(user.avatarPath) ?? user.avatarUrl;
}

/** 換隊時，還沒結算的報名一起改到新戰隊，結算後的積分留在原戰隊；副隊長身分不帶走 */
export async function moveToTeam(ex: Executor, userId: number, teamId: number | null) {
  await ex.update(users).set({ teamId, viceCaptain: false }).where(eq(users.id, userId));
  await ex
    .update(entries)
    .set({ teamId })
    .where(and(eq(entries.userId, userId), inArray(entries.eventId, ex.select({ id: events.id }).from(events).where(isNull(events.finalizedAt)))));
}

/** 選手只能看到自己目前所屬戰隊的名單；隊長排在最前 */
export async function teamRoster(user: MemberUser): Promise<MyTeam | null> {
  if (!user.teamId) return null;
  const [team] = await db.select().from(teams).where(eq(teams.id, user.teamId));
  if (!team) return null;
  const people = await db
    .select({ id: users.id, name: users.displayName, avatarUrl: users.avatarUrl, avatarPath: users.avatarPath, viceCaptain: users.viceCaptain })
    .from(users)
    .where(eq(users.teamId, team.id))
    .orderBy(asc(users.displayName));
  const members = people
    .map((person) => ({
      userId: person.id,
      name: person.name,
      avatarUrl: avatarOf(person),
      captain: person.id === team.captainUserId,
      viceCaptain: person.viceCaptain,
    }))
    .sort((a, b) => Number(b.captain) - Number(a.captain) || Number(b.viceCaptain) - Number(a.viceCaptain) || a.name.localeCompare(b.name, 'zh-Hant'));
  const manager = team.captainUserId === user.id || members.some((m) => m.userId === user.id && m.viceCaptain);
  const requests = manager ? await pendingRequests(team.id) : [];
  return {
    id: team.id,
    name: team.name,
    logoUrl: logoUrl(team.logoPath),
    description: team.description,
    members,
    requests,
    recruit: toRecruit(team),
    announcements: await teamAnnouncementsOf(team.id),
  };
}

export async function toMember(user: MemberUser): Promise<Member> {
  const team = user.teamId ? (await db.select().from(teams).where(eq(teams.id, user.teamId)))[0] ?? null : null;
  const season = await currentSeason();
  return {
    id: user.id,
    memberNo: user.memberNo,
    displayName: user.displayName,
    email: user.email,
    avatarUrl: avatarOf(user),
    customAvatar: user.avatarPath !== null,
    bio: user.bio,
    instagram: user.instagram,
    lineCommunity: user.lineCommunity,
    team: team ? toTeamSummary(team) : null,
    teamRequest: user.teamId === null ? await myTeamRequest(user.id) : null,
    isCaptain: team?.captainUserId === user.id,
    isViceCaptain: team !== null && user.viceCaptain,
    profileComplete: user.profileCompletedAt !== null,
    ...wornOf(await equippedTitles([user.id]), user.id),
    equippedTitleId: user.equippedTitleId,
    equippedTitleFrameId: user.equippedTitleFrameId,
    equippedDecorationTitleId: user.equippedDecorationTitleId,
    customTitles: await ownedCustomTitles(user.id),
    equippedRankingBarId: user.equippedRankingBarId,
    rankingBarCarousel: await rankingBarCarousel(user.id),
    rankingBars: await ownedRankingBars(user.id),
    teamFrame: user.teamFrame,
    equippedFrameId: user.equippedFrameId,
    avatarFrames: await ownedAvatarFrames(user.id),
    teamFrameRank: await availableTeamFrameRank(user.id, season?.id ?? null),
    pointBalance: user.pointBalance,
    bonusBalance: user.bonusBalance,
    signupReward: await signupReward(user),
  };
}

/** 填完選手資料可以拿到幾點：進行中的註冊任務合計，扣掉已經拿過的（例如改成自動發放前掃碼領過） */
export async function signupReward(user: Pick<MemberUser, 'id' | 'profileCompletedAt'>): Promise<number> {
  if (user.profileCompletedAt) return 0;
  const rows = await db
    .select()
    .from(missions)
    .where(
      and(
        eq(missions.kind, 'signup'),
        eq(missions.active, true),
        sql`not exists (select 1 from ${pointLedger} where ${pointLedger.userId} = ${user.id} and ${pointLedger.missionId} = ${missions.id})`,
      ),
    );
  const now = new Date();
  return rows.filter((m) => missionOpen(m, now)).reduce((sum, m) => sum + m.points, 0);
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

    const created = await insertMember(tx, { displayName: profile.name.slice(0, 40), email: profile.email, avatarUrl: profile.picture });
    await tx.insert(oauthAccounts).values({ provider: profile.provider, subject: profile.subject, userId: created.id });
    return created;
  });
}

/** 建立會員並配發會員編號（編號由 id 決定，所以先取號再寫入） */
export async function insertMember(ex: Executor, values: Omit<typeof users.$inferInsert, 'id' | 'memberNo'>): Promise<MemberUser> {
  const [{ next }] = (await ex.execute<{ next: number }>(sql`select nextval(pg_get_serial_sequence('users', 'id'))::int as next`)).rows as [
    { next: number },
  ];
  const [created] = await ex
    .insert(users)
    .values({ ...values, id: next, memberNo: formatMemberNo(next) })
    .returning();
  return created!;
}
