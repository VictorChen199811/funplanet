import { waitlistPosition } from '@funplanet/domain';
import type { EventDetail, EventSummary, RosterEntry, StaffEventDetail, StaffEventEntry } from '@funplanet/shared';
import { and, asc, eq, gte, inArray, lt, ne, sql, type SQL } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { entries, events, teams, users } from '../db/schema.js';
import { notFound } from '../http.js';

type EventRow = typeof events.$inferSelect;

const counts = {
  confirmed: sql<number>`(count(${entries.id}) filter (where ${entries.status} = 'confirmed'))::int`,
  waitlisted: sql<number>`(count(${entries.id}) filter (where ${entries.status} = 'waitlisted'))::int`,
  checkedIn: sql<number>`(count(${entries.id}) filter (where ${entries.checkedInAt} is not null and ${entries.status} in ('confirmed', 'waitlisted')))::int`,
};

function toSummary(row: EventRow, c: { confirmed: number; waitlisted: number; checkedIn: number }): EventSummary {
  return {
    id: row.id,
    name: row.name,
    venueId: row.venueId,
    seasonId: row.seasonId,
    startsAt: row.startsAt.toISOString(),
    state: row.state,
    format: row.format,
    capacity: row.capacity,
    entryFee: row.entryFee,
    confirmed: c.confirmed,
    waitlisted: c.waitlisted,
    checkedIn: c.checkedIn,
    registrationOpensAt: row.registrationOpensAt?.toISOString() ?? null,
    registrationClosesAt: row.registrationClosesAt?.toISOString() ?? null,
  };
}

export interface EventFilter {
  venueId?: string;
  seasonId?: number;
  includeDrafts?: boolean;
  from?: Date;
  to?: Date;
}

export async function listEvents(filter: EventFilter, ex: Executor = db): Promise<EventSummary[]> {
  const where: SQL[] = [];
  if (!filter.includeDrafts) where.push(ne(events.state, 'draft'));
  if (filter.venueId) where.push(eq(events.venueId, filter.venueId));
  if (filter.seasonId) where.push(eq(events.seasonId, filter.seasonId));
  if (filter.from) where.push(gte(events.startsAt, filter.from));
  if (filter.to) where.push(lt(events.startsAt, filter.to));
  const rows = await ex
    .select({ event: events, ...counts })
    .from(events)
    .leftJoin(entries, eq(entries.eventId, events.id))
    .where(where.length ? and(...where) : undefined)
    .groupBy(events.id)
    .orderBy(asc(events.startsAt), asc(events.id));
  return rows.map((r) => toSummary(r.event, r));
}

export async function getEventRow(id: number, ex: Executor = db): Promise<EventRow> {
  const [row] = await ex.select().from(events).where(eq(events.id, id));
  if (!row) throw notFound('找不到這場賽事');
  return row;
}

export async function getEventSummary(id: number, ex: Executor = db): Promise<EventSummary> {
  const [row] = await ex
    .select({ event: events, ...counts })
    .from(events)
    .leftJoin(entries, eq(entries.eventId, events.id))
    .where(eq(events.id, id))
    .groupBy(events.id);
  if (!row) throw notFound('找不到這場賽事');
  return toSummary(row.event, row);
}

export function isRegistrationOpen(event: EventRow, now = new Date()): boolean {
  if (event.state !== 'registration') return false;
  if (event.registrationOpensAt && event.registrationOpensAt > now) return false;
  if (event.registrationClosesAt && event.registrationClosesAt <= now) return false;
  return true;
}

export async function eventEntries(eventId: number, ex: Executor = db) {
  return ex
    .select({
      entry: entries,
      name: users.displayName,
      memberNo: users.memberNo,
      teamName: teams.name,
    })
    .from(entries)
    .innerJoin(users, eq(entries.userId, users.id))
    .leftJoin(teams, eq(entries.teamId, teams.id))
    .where(eq(entries.eventId, eventId))
    .orderBy(asc(entries.id));
}

export function toEntryState(e: typeof entries.$inferSelect) {
  return { id: e.id, status: e.status, position: e.id, checkedIn: e.checkedInAt !== null, reserved: e.reserved };
}

export async function getEventDetail(id: number, viewerUserId: number | null, options: { includeDrafts?: boolean } = {}): Promise<EventDetail> {
  const event = await getEventRow(id);
  if (event.state === 'draft' && !options.includeDrafts) throw notFound('找不到這場賽事');
  const summary = await getEventSummary(id);
  const rows = await eventEntries(id);
  const states = rows.map((r) => toEntryState(r.entry));

  const showRoster = event.publicRoster || options.includeDrafts;
  const roster: RosterEntry[] = showRoster
    ? rows
        .filter((r) => r.entry.status === 'confirmed' || r.entry.status === 'waitlisted')
        .map((r) => ({
          entryId: r.entry.id,
          name: r.name,
          teamName: r.teamName,
          status: r.entry.status,
          checkedIn: r.entry.checkedInAt !== null,
          finalRank: r.entry.finalRank,
        }))
    : [];

  const mine = viewerUserId ? rows.find((r) => r.entry.userId === viewerUserId) : undefined;
  const activeOrder = rows.filter((r) => r.entry.status !== 'cancelled').map((r) => r.entry.id);

  return {
    ...summary,
    description: event.description,
    prizes: event.prizes,
    formatOptions: event.formatOptions,
    publicRoster: event.publicRoster,
    roster,
    myEntry: mine
      ? {
          id: mine.entry.id,
          status: mine.entry.status,
          position: activeOrder.indexOf(mine.entry.id) + 1,
          waitlistPosition: waitlistPosition(states, mine.entry.id),
          checkedIn: mine.entry.checkedInAt !== null,
        }
      : null,
  };
}

export async function getStaffEventDetail(id: number): Promise<StaffEventDetail> {
  const detail = await getEventDetail(id, null, { includeDrafts: true });
  const rows = await eventEntries(id);
  const list: StaffEventEntry[] = rows.map((r) => ({
    id: r.entry.id,
    userId: r.entry.userId,
    memberNo: r.memberNo,
    name: r.name,
    teamName: r.teamName,
    status: r.entry.status,
    position: r.entry.id,
    checkedInAt: r.entry.checkedInAt?.toISOString() ?? null,
    reserved: r.entry.reserved,
    finalRank: r.entry.finalRank,
    points: r.entry.points,
  }));
  return { ...detail, entries: list };
}

export async function lockEvent(tx: Executor, id: number): Promise<EventRow> {
  const [row] = await tx.select().from(events).where(eq(events.id, id)).for('update');
  if (!row) throw notFound('找不到這場賽事');
  return row;
}

export async function entriesByIds(ids: number[], ex: Executor = db) {
  if (ids.length === 0) return [];
  return ex
    .select({ id: entries.id, userId: entries.userId, name: users.displayName, teamName: teams.name })
    .from(entries)
    .innerJoin(users, eq(entries.userId, users.id))
    .leftJoin(teams, eq(entries.teamId, teams.id))
    .where(inArray(entries.id, ids));
}
