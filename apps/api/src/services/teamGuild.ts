import type { TeamAnnouncement, TeamDirectoryEntry, TeamProfile, TeamProfileMember, TeamRecruit } from '@funplanet/shared';
import { and, count, desc, eq, isNotNull, ne } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { teamAnnouncements, teams, users } from '../db/schema.js';
import { notFound } from '../http.js';
import { currentSeason, logoUrl } from './config.js';
import { avatarOf } from './members.js';
import { createNotifications, sendPush, type NotificationInput } from './notify.js';
import { teamRankings } from './rankings.js';
import { managedTeam } from './teamMembership.js';

type TeamRow = typeof teams.$inferSelect;

/** 隊員頁一次顯示的公告數 */
const ANNOUNCEMENT_LIMIT = 20;

export function toRecruit(team: TeamRow): TeamRecruit {
  return { recruiting: team.recruiting, message: team.recruitMessage, memberLimit: team.memberLimit };
}

export async function memberCount(ex: Executor, teamId: number): Promise<number> {
  const [row] = await ex.select({ n: count() }).from(users).where(eq(users.teamId, teamId));
  return row?.n ?? 0;
}

export function isFull(team: TeamRow, members: number): boolean {
  return team.memberLimit !== null && members >= team.memberLimit;
}

/** 公開戰隊頁：目前隊員依本季貢獻排序，前三名標出貢獻名次 */
export async function teamProfile(teamId: number): Promise<TeamProfile> {
  const [team] = await db.select().from(teams).where(eq(teams.id, teamId));
  if (!team?.active) throw notFound('找不到這支戰隊');
  const season = await currentSeason();
  const [people, ranking] = await Promise.all([
    db
      .select({ id: users.id, name: users.displayName, avatarUrl: users.avatarUrl, avatarPath: users.avatarPath, viceCaptain: users.viceCaptain })
      .from(users)
      .where(eq(users.teamId, team.id)),
    season ? teamRankings({ seasonId: season.id }) : Promise.resolve([]),
  ]);
  const row = ranking.find((r) => r.teamId === team.id);
  const pointsOf = new Map(row?.members.map((m) => [m.userId, m.points]) ?? []);
  const members: TeamProfileMember[] = people
    .map((p) => ({
      userId: p.id,
      name: p.name,
      avatarUrl: avatarOf(p),
      captain: p.id === team.captainUserId,
      viceCaptain: p.viceCaptain,
      points: pointsOf.get(p.id) ?? 0,
      contributionRank: null as number | null,
    }))
    .sort(
      (a, b) =>
        b.points - a.points ||
        Number(b.captain) - Number(a.captain) ||
        Number(b.viceCaptain) - Number(a.viceCaptain) ||
        a.name.localeCompare(b.name, 'zh-Hant'),
    );
  members.filter((m) => m.points > 0).slice(0, 3).forEach((m, i) => (m.contributionRank = i + 1));
  return {
    id: team.id,
    name: team.name,
    logoUrl: logoUrl(team.logoPath),
    venueId: team.venueId,
    description: team.description,
    recruit: toRecruit(team),
    memberCount: members.length,
    full: isFull(team, members.length),
    season: season ? { id: season.id, name: season.name } : null,
    rank: row?.rank ?? null,
    points: row?.points ?? 0,
    members,
  };
}

/** 找戰隊列表：所有啟用中的戰隊，附招募狀態、人數、隊長與本季名次 */
export async function teamDirectory(): Promise<TeamDirectoryEntry[]> {
  const season = await currentSeason();
  const [rows, people, ranking] = await Promise.all([
    db.select().from(teams).where(eq(teams.active, true)),
    db.select({ id: users.id, name: users.displayName, teamId: users.teamId }).from(users).where(isNotNull(users.teamId)),
    season ? teamRankings({ seasonId: season.id }) : Promise.resolve([]),
  ]);
  const counts = new Map<number, number>();
  const byId = new Map(people.map((p) => [p.id, p]));
  for (const p of people) counts.set(p.teamId!, (counts.get(p.teamId!) ?? 0) + 1);
  const ranked = new Map(ranking.map((r) => [r.teamId, r]));
  return rows.map((team) => {
    const members = counts.get(team.id) ?? 0;
    const row = ranked.get(team.id);
    // 隊長要還在這支隊上才算數，和公開戰隊頁一致
    const captain = team.captainUserId === null ? undefined : byId.get(team.captainUserId);
    return {
      id: team.id,
      name: team.name,
      logoUrl: logoUrl(team.logoPath),
      venueId: team.venueId,
      description: team.description,
      recruit: toRecruit(team),
      captainName: captain?.teamId === team.id ? captain.name : null,
      memberCount: members,
      full: isFull(team, members),
      rank: row?.rank ?? null,
      points: row?.points ?? 0,
      createdAt: team.createdAt.toISOString(),
    };
  });
}

export async function teamAnnouncementsOf(teamId: number): Promise<TeamAnnouncement[]> {
  const rows = await db
    .select({ a: teamAnnouncements, authorName: users.displayName })
    .from(teamAnnouncements)
    .leftJoin(users, eq(users.id, teamAnnouncements.authorUserId))
    .where(eq(teamAnnouncements.teamId, teamId))
    .orderBy(desc(teamAnnouncements.pinned), desc(teamAnnouncements.createdAt), desc(teamAnnouncements.id))
    .limit(ANNOUNCEMENT_LIMIT);
  return rows.map((r) => ({ id: r.a.id, body: r.a.body, pinned: r.a.pinned, authorName: r.authorName, createdAt: r.a.createdAt.toISOString() }));
}

/** 發布公告並通知其他隊員 */
export async function postAnnouncement(managerId: number, body: string, pinned: boolean) {
  const notes: NotificationInput[] = [];
  await db.transaction(async (tx) => {
    const { team } = await managedTeam(tx, managerId);
    await tx.insert(teamAnnouncements).values({ teamId: team.id, authorUserId: managerId, body, pinned });
    const mates = await tx.select({ id: users.id }).from(users).where(and(eq(users.teamId, team.id), ne(users.id, managerId)));
    const preview = Array.from(body).length > 60 ? `${Array.from(body).slice(0, 60).join('')}…` : body;
    notes.push(...mates.map((m) => ({ userId: m.id, title: `「${team.name}」新公告`, body: preview, eventId: null, url: '/account?tab=team' })));
    await createNotifications(tx, notes);
  });
  await sendPush(notes);
}

async function ownAnnouncement(managerId: number, id: number) {
  const { team } = await managedTeam(db, managerId);
  const [row] = await db.select().from(teamAnnouncements).where(and(eq(teamAnnouncements.id, id), eq(teamAnnouncements.teamId, team.id)));
  if (!row) throw notFound('找不到這則公告');
  return row;
}

export async function setAnnouncementPinned(managerId: number, id: number, pinned: boolean) {
  const row = await ownAnnouncement(managerId, id);
  await db.update(teamAnnouncements).set({ pinned }).where(eq(teamAnnouncements.id, row.id));
}

export async function deleteAnnouncement(managerId: number, id: number) {
  const row = await ownAnnouncement(managerId, id);
  await db.delete(teamAnnouncements).where(eq(teamAnnouncements.id, row.id));
}
