import { teamScore } from '@funplanet/domain';
import { GAME_LABELS, type Game } from '@funplanet/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { auditLogs, entries, events, seasonPointAdjustments, seasons, staffAccounts, teamPointAdjustments, teams, users } from '../db/schema.js';
import { seasonResults } from './seasonResults.js';
import { badRequest, notFound } from '../http.js';
import { writeAudit } from './audit.js';
import { createNotifications, sendPush } from './notify.js';
import { grantTitles, titleNotices } from './titles.js';

/** 這位選手在這個賽季的積分：賽事得分加上手動調整 */
async function seasonPointTotal(ex: Executor, seasonId: number, userId: number, game: Game) {
  const eventRows = await ex
    .select({ points: entries.points })
    .from(entries)
    .innerJoin(events, eq(entries.eventId, events.id))
    .where(and(eq(entries.userId, userId), eq(events.seasonId, seasonId), eq(events.game, game), eq(events.state, 'finished')));
  const [adjusted] = await ex
    .select({ sum: sql<number>`coalesce(sum(${seasonPointAdjustments.delta}), 0)::int` })
    .from(seasonPointAdjustments)
    .where(and(eq(seasonPointAdjustments.seasonId, seasonId), eq(seasonPointAdjustments.userId, userId), eq(seasonPointAdjustments.game, game)));
  return eventRows.reduce((sum, r) => sum + (r.points ?? 0), 0) + (adjusted?.sum ?? 0);
}

/** 這場計入排名的積分：買命時每條命的積分加總，戰隊取最好名次那條命的 */
async function countedEventPoints(ex: Executor, seasonId: number, userId: number, eventId: number) {
  const rows = await ex
    .select({
      id: entries.id,
      rank: entries.finalRank,
      points: entries.points,
      teamId: entries.teamId,
      eventName: events.name,
      seasonId: events.seasonId,
      state: events.state,
      game: events.game,
    })
    .from(entries)
    .innerJoin(events, eq(entries.eventId, events.id))
    .where(and(eq(entries.userId, userId), eq(entries.eventId, eventId)));
  const row = rows[0];
  if (!row || row.seasonId !== seasonId || row.state !== 'finished') return null;
  const points = rows.reduce((sum, r) => sum + (r.points ?? 0), 0);
  // 名次範圍外只拿到參賽積分的選手沒有名次，戰隊取最早那條命的
  const scored = [...rows].sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.id - b.id)[0];
  if (!scored || (scored.rank === null && points === 0)) return null;
  return { points, teamId: scored.teamId, eventName: row.eventName, game: row.game };
}

/** 買命的多條命併成一列：積分加總，名次與戰隊取最好的那條命 */
function mergeLives<R extends { eventId: number; rank: number | null; points: number | null }>(rows: R[]): R[] {
  const byEvent = new Map<number, R>();
  for (const r of rows) {
    const prev = byEvent.get(r.eventId);
    if (!prev) {
      byEvent.set(r.eventId, { ...r });
      continue;
    }
    const points = (prev.points ?? 0) + (r.points ?? 0);
    const better = r.rank !== null && (prev.rank === null || r.rank < prev.rank);
    byEvent.set(r.eventId, { ...(better ? r : prev), points });
  }
  return [...byEvent.values()];
}

export async function playerSeasonLedger(seasonId: number, userId: number, game: Game = 'beyblade') {
  const [season] = await db.select().from(seasons).where(eq(seasons.id, seasonId));
  if (!season) throw notFound('找不到這個賽季');
  const [person] = await db
    .select({ user: users, teamName: teams.name })
    .from(users)
    .leftJoin(teams, eq(users.teamId, teams.id))
    .where(eq(users.id, userId));
  if (!person) throw notFound('找不到這位選手');

  const eventRows = await db
    .select({
      eventId: events.id,
      eventName: events.name,
      date: events.startsAt,
      rank: entries.finalRank,
      points: entries.points,
      teamId: entries.teamId,
    })
    .from(entries)
    .innerJoin(events, eq(entries.eventId, events.id))
    .where(and(eq(entries.userId, userId), eq(events.seasonId, seasonId), eq(events.game, game), eq(events.state, 'finished')));

  const adjustments = await db
    .select({
      id: seasonPointAdjustments.id,
      delta: seasonPointAdjustments.delta,
      reason: seasonPointAdjustments.reason,
      teamId: seasonPointAdjustments.teamId,
      eventId: seasonPointAdjustments.eventId,
      teamName: teams.name,
      staffName: staffAccounts.displayName,
      createdAt: seasonPointAdjustments.createdAt,
    })
    .from(seasonPointAdjustments)
    .leftJoin(teams, eq(seasonPointAdjustments.teamId, teams.id))
    .innerJoin(staffAccounts, eq(seasonPointAdjustments.createdByStaffId, staffAccounts.id))
    .where(and(eq(seasonPointAdjustments.seasonId, seasonId), eq(seasonPointAdjustments.userId, userId), eq(seasonPointAdjustments.game, game)))
    .orderBy(desc(seasonPointAdjustments.createdAt));

  const eventPoints = eventRows.reduce((sum, r) => sum + (r.points ?? 0), 0);
  const adjusted = adjustments.reduce((sum, r) => sum + r.delta, 0);
  const clawedEvents = new Set(adjustments.flatMap((r) => (r.eventId === null ? [] : [r.eventId])));

  return {
    game,
    user: {
      id: person.user.id,
      memberNo: person.user.memberNo,
      displayName: person.user.displayName,
      teamId: person.user.teamId,
      teamName: person.teamName,
    },
    eventPoints,
    adjusted,
    total: eventPoints + adjusted,
    events: mergeLives(eventRows)
      .map((r) => ({
        eventId: r.eventId,
        eventName: r.eventName,
        date: r.date.toISOString(),
        rank: r.rank,
        points: r.points ?? 0,
        teamId: r.teamId,
        clawed: clawedEvents.has(r.eventId),
      }))
      .sort((a, b) => b.date.localeCompare(a.date)),
    adjustments: adjustments.map((r) => ({
      id: r.id,
      delta: r.delta,
      reason: r.reason,
      teamName: r.teamName,
      staffName: r.staffName,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export async function adjustSeasonPoints(input: {
  seasonId: number;
  userId: number;
  delta: number;
  reason: string;
  applyToTeam: boolean;
  staffId: number;
  eventId?: number;
  game: Game;
}) {
  const reason = input.reason.trim();
  if (input.delta === 0) throw badRequest('增減不能是 0');
  if (!reason) throw badRequest('請填寫調整原因');

  const { row, pushes } = await db.transaction(async (tx) => {
    const [season] = await tx.select().from(seasons).where(eq(seasons.id, input.seasonId));
    if (!season) throw notFound('找不到這個賽季');
    const [user] = await tx.select().from(users).where(eq(users.id, input.userId)).for('update');
    if (!user) throw notFound('找不到這位選手');

    let teamId = input.applyToTeam ? user.teamId : null;
    let eventId: number | null = null;
    if (input.eventId) {
      const awarded = await countedEventPoints(tx, input.seasonId, input.userId, input.eventId);
      if (!awarded) throw notFound('找不到這場賽事的積分');
      if (awarded.game !== input.game) throw badRequest(`這場賽事不是${GAME_LABELS[input.game]}`);
      if (awarded.points <= 0) throw badRequest('這場沒有可扣回的積分');
      if (input.delta !== -awarded.points) throw badRequest('扣回的分數要等於這場取得的積分');
      const [prior] = await tx
        .select({ id: seasonPointAdjustments.id })
        .from(seasonPointAdjustments)
        .where(
          and(
            eq(seasonPointAdjustments.seasonId, input.seasonId),
            eq(seasonPointAdjustments.userId, input.userId),
            eq(seasonPointAdjustments.eventId, input.eventId),
          ),
        )
        .limit(1);
      if (prior) throw badRequest('這場積分已經扣回');
      eventId = input.eventId;
      teamId = input.applyToTeam ? awarded.teamId : null;
    }

    const total = await seasonPointTotal(tx, input.seasonId, input.userId, input.game);
    if (total + input.delta < 0) throw badRequest(`積分不足，目前只有 ${total} 分`);

    let teamName: string | null = null;
    if (teamId !== null) {
      const [team] = await tx.select({ name: teams.name }).from(teams).where(eq(teams.id, teamId));
      teamName = team?.name ?? null;
    }

    const [row] = await tx
      .insert(seasonPointAdjustments)
      .values({
        seasonId: input.seasonId,
        userId: input.userId,
        teamId,
        eventId,
        game: input.game,
        delta: input.delta,
        reason,
        createdByStaffId: input.staffId,
      })
      .returning();

    await writeAudit(tx, {
      staffId: input.staffId,
      action: 'season.points.adjust',
      entityType: 'season',
      entityId: String(input.seasonId),
      summary: `${GAME_LABELS[input.game]}｜${user.displayName} ${input.delta > 0 ? '+' : ''}${input.delta} 分：${reason}`,
      payload: {
        userId: input.userId,
        displayName: user.displayName,
        delta: input.delta,
        reason,
        scope: teamId === null ? 'person' : 'person-and-team',
        teamId,
        teamName,
        eventId,
        game: input.game,
        adjustmentId: row!.id,
      },
    });

    const items = teamId ? titleNotices(await grantTitles(tx, [input.userId])) : [];
    await createNotifications(tx, items);
    return { row: row!, pushes: items };
  });
  await sendPush(pushes);
  return row;
}

function payloadObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function payloadTeamId(payload: Record<string, unknown>) {
  return typeof payload.teamId === 'number' ? payload.teamId : null;
}

function payloadTeamName(payload: Record<string, unknown>) {
  return typeof payload.teamName === 'string' && payload.teamName.trim() ? payload.teamName : null;
}

/** 個人調整看有沒有同時計入戰隊；戰隊調整一律只動戰隊 */
function pointAuditScope(action: string, payload: Record<string, unknown>) {
  if (action === 'season.team-points.adjust') return 'team' as const;
  return payloadTeamId(payload) === null ? ('person' as const) : ('person-and-team' as const);
}

export const AUDIT_PAGE_SIZE = 20;

export async function seasonPointAudit(seasonId: number, page = 1, pageSize = AUDIT_PAGE_SIZE) {
  const [season] = await db.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, seasonId));
  if (!season) throw notFound('找不到這個賽季');
  const where = and(
    eq(auditLogs.entityType, 'season'),
    eq(auditLogs.entityId, String(seasonId)),
    inArray(auditLogs.action, ['season.points.adjust', 'season.team-points.adjust']),
  );
  const [counted] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(auditLogs)
    .innerJoin(staffAccounts, eq(auditLogs.staffId, staffAccounts.id))
    .where(where);
  const total = counted?.total ?? 0;
  const rows = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      summary: auditLogs.summary,
      payload: auditLogs.payload,
      createdAt: auditLogs.createdAt,
      staffName: staffAccounts.displayName,
    })
    .from(auditLogs)
    .innerJoin(staffAccounts, eq(auditLogs.staffId, staffAccounts.id))
    .where(where)
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const parsed = rows.map((row) => ({ row, payload: payloadObject(row.payload) }));
  const missingTeamIds = [
    ...new Set(
      parsed.flatMap(({ payload }) => {
        const teamId = payloadTeamId(payload);
        return teamId !== null && !payloadTeamName(payload) ? [teamId] : [];
      }),
    ),
  ];
  const teamNames = new Map<number, string>();
  if (missingTeamIds.length > 0) {
    const found = await db.select({ id: teams.id, name: teams.name }).from(teams).where(inArray(teams.id, missingTeamIds));
    for (const team of found) teamNames.set(team.id, team.name);
  }

  return {
    items: parsed.map(({ row, payload }) => {
      const teamId = payloadTeamId(payload);
      const scope = pointAuditScope(row.action, payload);
      const teamName = payloadTeamName(payload) ?? (teamId === null ? null : (teamNames.get(teamId) ?? null));
      return {
        id: row.id,
        action: row.action,
        scope,
        teamName: scope === 'person' ? null : teamName,
        summary: row.summary,
        payload: row.payload,
        staffName: row.staffName,
        createdAt: row.createdAt.toISOString(),
      };
    }),
    total,
    page,
    pageSize,
  };
}

export async function teamSeasonLedger(seasonId: number, teamId: number, game: Game = 'beyblade') {
  const [season] = await db.select({ teamScoringLimit: seasons.teamScoringLimit }).from(seasons).where(eq(seasons.id, seasonId));
  if (!season) throw notFound('找不到這個賽季');
  const [team] = await db.select().from(teams).where(eq(teams.id, teamId));
  if (!team) throw notFound('找不到這支戰隊');

  const results = (await seasonResults({ seasonId, game })).filter((r) => r.teamId === teamId);
  const { memberPoints } = teamScore(results, season.teamScoringLimit);
  const adjustments = await db
    .select({
      id: teamPointAdjustments.id,
      delta: teamPointAdjustments.delta,
      reason: teamPointAdjustments.reason,
      staffName: staffAccounts.displayName,
      createdAt: teamPointAdjustments.createdAt,
    })
    .from(teamPointAdjustments)
    .innerJoin(staffAccounts, eq(teamPointAdjustments.createdByStaffId, staffAccounts.id))
    .where(and(eq(teamPointAdjustments.seasonId, seasonId), eq(teamPointAdjustments.teamId, teamId), eq(teamPointAdjustments.game, game)))
    .orderBy(desc(teamPointAdjustments.createdAt));
  const adjusted = adjustments.reduce((sum, r) => sum + r.delta, 0);

  return {
    game,
    team: { id: team.id, name: team.name },
    memberPoints,
    adjusted,
    total: memberPoints + adjusted,
    adjustments: adjustments.map((r) => ({
      id: r.id,
      delta: r.delta,
      reason: r.reason,
      staffName: r.staffName,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

/** 只改戰隊排名，不改任何選手的個人積分 */
export async function adjustTeamPoints(input: { seasonId: number; teamId: number; delta: number; reason: string; staffId: number; game: Game }) {
  const reason = input.reason.trim();
  if (input.delta === 0) throw badRequest('增減不能是 0');
  if (!reason) throw badRequest('請填寫調整原因');

  await db.transaction(async (tx) => {
    const [season] = await tx.select({ teamScoringLimit: seasons.teamScoringLimit }).from(seasons).where(eq(seasons.id, input.seasonId));
    if (!season) throw notFound('找不到這個賽季');
    const [team] = await tx.select().from(teams).where(eq(teams.id, input.teamId)).for('update');
    if (!team) throw notFound('找不到這支戰隊');

    const results = (await seasonResults({ seasonId: input.seasonId, game: input.game }, tx)).filter((r) => r.teamId === input.teamId);
    const { points: total } = teamScore(results, season.teamScoringLimit);
    if (total + input.delta < 0) throw badRequest(`戰隊積分不足，目前只有 ${total} 分`);

    const [row] = await tx
      .insert(teamPointAdjustments)
      .values({
        seasonId: input.seasonId,
        teamId: input.teamId,
        game: input.game,
        delta: input.delta,
        reason,
        createdByStaffId: input.staffId,
      })
      .returning();

    await writeAudit(tx, {
      staffId: input.staffId,
      action: 'season.team-points.adjust',
      entityType: 'season',
      entityId: String(input.seasonId),
      summary: `${GAME_LABELS[input.game]}｜${team.name} ${input.delta > 0 ? '+' : ''}${input.delta} 分：${reason}`,
      payload: { scope: 'team', teamId: team.id, teamName: team.name, game: input.game, delta: input.delta, reason, adjustmentId: row!.id },
    });
  });
}
