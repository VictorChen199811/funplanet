import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { auditLogs, entries, events, seasonPointAdjustments, seasons, staffAccounts, teams, users } from '../db/schema.js';
import { badRequest, notFound } from '../http.js';
import { writeAudit } from './audit.js';
import { createNotifications, sendPush } from './notify.js';
import { grantTitles, titleNotices } from './titles.js';

export async function playerSeasonLedger(seasonId: number, userId: number) {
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
    })
    .from(entries)
    .innerJoin(events, eq(entries.eventId, events.id))
    .where(and(eq(entries.userId, userId), eq(events.seasonId, seasonId), eq(events.state, 'finished')));

  const adjustments = await db
    .select({
      id: seasonPointAdjustments.id,
      delta: seasonPointAdjustments.delta,
      reason: seasonPointAdjustments.reason,
      teamId: seasonPointAdjustments.teamId,
      teamName: teams.name,
      staffName: staffAccounts.displayName,
      createdAt: seasonPointAdjustments.createdAt,
    })
    .from(seasonPointAdjustments)
    .leftJoin(teams, eq(seasonPointAdjustments.teamId, teams.id))
    .innerJoin(staffAccounts, eq(seasonPointAdjustments.createdByStaffId, staffAccounts.id))
    .where(and(eq(seasonPointAdjustments.seasonId, seasonId), eq(seasonPointAdjustments.userId, userId)))
    .orderBy(desc(seasonPointAdjustments.createdAt));

  const eventPoints = eventRows.reduce((sum, r) => sum + (r.points ?? 0), 0);
  const adjusted = adjustments.reduce((sum, r) => sum + r.delta, 0);

  return {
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
    events: eventRows
      .map((r) => ({
        eventId: r.eventId,
        eventName: r.eventName,
        date: r.date.toISOString(),
        rank: r.rank,
        points: r.points ?? 0,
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
}) {
  const reason = input.reason.trim();
  if (input.delta === 0) throw badRequest('增減不能是 0');
  if (!reason) throw badRequest('請填寫調整原因');

  const { row, pushes } = await db.transaction(async (tx) => {
    const [season] = await tx.select().from(seasons).where(eq(seasons.id, input.seasonId));
    if (!season) throw notFound('找不到這個賽季');
    const [user] = await tx.select().from(users).where(eq(users.id, input.userId));
    if (!user) throw notFound('找不到這位選手');

    const teamId = input.applyToTeam ? user.teamId : null;
    const [row] = await tx
      .insert(seasonPointAdjustments)
      .values({
        seasonId: input.seasonId,
        userId: input.userId,
        teamId,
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
      summary: `${user.displayName} ${input.delta > 0 ? '+' : ''}${input.delta} 分：${reason}`,
      payload: {
        userId: input.userId,
        displayName: user.displayName,
        delta: input.delta,
        reason,
        teamId,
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

export async function seasonPointAudit(seasonId: number, limit = 50) {
  const [season] = await db.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, seasonId));
  if (!season) throw notFound('找不到這個賽季');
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
    .where(and(eq(auditLogs.entityType, 'season'), eq(auditLogs.entityId, String(seasonId)), eq(auditLogs.action, 'season.points.adjust')))
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    summary: r.summary,
    payload: r.payload,
    staffName: r.staffName,
    createdAt: r.createdAt.toISOString(),
  }));
}
