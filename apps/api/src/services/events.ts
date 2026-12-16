import { normalizePointsRule, waitlistPosition } from '@funplanet/domain';
import { isTeamFormat, DEFAULT_TEAM_SIZE, lifeName, MAX_EVENT_PHOTOS, seatCount, type EventDetail, type EventPhoto, type EventSquad, type EventSummary, type MySquad, type RosterEntry, type StaffEventDetail, type StaffEventEntry } from '@funplanet/shared';
import { and, asc, eq, gte, inArray, isNull, lt, ne, sql, type SQL } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { entries, eventPhotos, events, heatLanes, heats, matches, teams, users } from '../db/schema.js';
import { wornCustomFrameIds } from './avatarFrames.js';
import { eventDecoration } from './eventDecorations.js';
import { currentSeason, logoUrl } from './config.js';
import { avatarOf } from './members.js';
import { wornRankingBars } from './rankingBars.js';
import { wornTeamFrameRanks } from './teamFrames.js';
import { equippedTitles, wornOf } from './titles.js';
import { badRequest, notFound } from '../http.js';
import { listSquads, squadCodes } from './squads.js';

type EventRow = typeof events.$inferSelect;

const counts = {
  confirmed: sql<number>`(count(${entries.id}) filter (where ${entries.status} = 'confirmed'))::int`,
  waitlisted: sql<number>`(count(${entries.id}) filter (where ${entries.status} = 'waitlisted'))::int`,
  checkedIn: sql<number>`(count(${entries.id}) filter (where ${entries.checkedInAt} is not null and ${entries.status} in ('confirmed', 'waitlisted')))::int`,
};

/** 這場能收幾筆正取報名；團體賽的名額是隊伍數 */
export function eventSeats(row: Pick<EventRow, 'format' | 'capacity' | 'formatOptions'>): number {
  return seatCount(row.format, row.capacity, row.formatOptions.teamSize);
}

function toSummary(row: EventRow, c: { confirmed: number; waitlisted: number; checkedIn: number }): EventSummary {
  return {
    coverUrl: logoUrl(row.coverPath),
    id: row.id,
    name: row.name,
    venueId: row.venueId,
    seasonId: row.seasonId,
    startsAt: row.startsAt.toISOString(),
    state: row.state,
    game: row.game,
    format: row.format,
    capacity: row.capacity,
    seats: eventSeats(row),
    teamSize: isTeamFormat(row.format) ? row.formatOptions.teamSize ?? DEFAULT_TEAM_SIZE : null,
    entryFee: row.entryFee,
    participationPoints: row.participationPoints,
    attendancePoints: row.attendancePoints,
    confirmed: c.confirmed,
    waitlisted: c.waitlisted,
    checkedIn: c.checkedIn,
    registrationOpensAt: row.registrationOpensAt?.toISOString() ?? null,
    registrationClosesAt: row.registrationClosesAt?.toISOString() ?? null,
  };
}

export interface EventFilter {
  venueId?: string;
  /** null：只列沒有歸屬賽季的賽事 */
  seasonId?: number | null;
  includeDrafts?: boolean;
  from?: Date;
  to?: Date;
}

export async function listEvents(filter: EventFilter, ex: Executor = db): Promise<EventSummary[]> {
  const where: SQL[] = [];
  if (!filter.includeDrafts) where.push(ne(events.state, 'draft'));
  if (filter.venueId) where.push(eq(events.venueId, filter.venueId));
  if (filter.seasonId === null) where.push(isNull(events.seasonId));
  else if (filter.seasonId) where.push(eq(events.seasonId, filter.seasonId));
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
  const rows = await ex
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
  return rows.map((r) => ({ ...r, name: lifeName(r.name, r.entry.life) }));
}

export function toEntryState(e: typeof entries.$inferSelect) {
  return { id: e.id, status: e.status, position: e.id, checkedIn: e.checkedInAt !== null, reserved: e.reserved };
}

export async function listEventPhotos(eventId: number, ex: Executor = db): Promise<EventPhoto[]> {
  const rows = await ex.select().from(eventPhotos).where(eq(eventPhotos.eventId, eventId)).orderBy(asc(eventPhotos.id));
  return rows.map((row) => ({ id: row.id, url: logoUrl(row.path)! }));
}

export async function addEventPhotos(eventId: number, filenames: string[]): Promise<void> {
  if (filenames.length === 0) throw badRequest('請選擇圖片');
  await db.transaction(async (tx) => {
    await lockEvent(tx, eventId);
    const existing = await tx.select({ id: eventPhotos.id }).from(eventPhotos).where(eq(eventPhotos.eventId, eventId));
    if (existing.length + filenames.length > MAX_EVENT_PHOTOS) throw badRequest(`這場最多 ${MAX_EVENT_PHOTOS} 張活動圖`);
    await tx.insert(eventPhotos).values(filenames.map((path) => ({ eventId, path })));
  });
}

export async function deleteEventPhoto(eventId: number, photoId: number): Promise<string> {
  const [row] = await db
    .delete(eventPhotos)
    .where(and(eq(eventPhotos.id, photoId), eq(eventPhotos.eventId, eventId)))
    .returning();
  if (!row) throw notFound('找不到這張活動圖');
  return row.path;
}

/** 賽事頁裡對所有人都一樣的部分，加上算 myEntries 需要的報名資料，可以整份快取 */
export interface EventDetailBase {
  detail: Omit<EventDetail, 'myEntries' | 'mySquad'>;
  entries: (EventDetail['myEntries'][number] & { userId: number; squadId: number | null })[];
  /** 團體賽各隊的加入代碼；只給隊員自己看，不放進公開資料 */
  squadCodes: Map<number, string>;
  /** 團體賽全部隊伍（不論名單是否公開），用來判斷觀眾是不是隊長 */
  privateSquads: EventSquad[];
}

export async function getEventDetailBase(id: number, options: { includeDrafts?: boolean } = {}): Promise<EventDetailBase> {
  const event = await getEventRow(id);
  if (event.state === 'draft' && !options.includeDrafts) throw notFound('找不到這場賽事');
  const showRoster = event.publicRoster || options.includeDrafts;
  const team = isTeamFormat(event.format);
  const [summary, rows, photos, participationDecoration, allSquads, codes] = await Promise.all([
    getEventSummary(id),
    eventEntries(id),
    listEventPhotos(id),
    eventDecoration(event),
    team ? listSquads(id) : Promise.resolve([]),
    team ? squadCodes(id) : Promise.resolve(new Map<number, string>()),
  ]);
  // 不公開名單時只留下隊伍本身給隊員看自己的隊伍，前台不列出
  const squads = showRoster ? allSquads : [];
  const states = rows.map((r) => toEntryState(r.entry));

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
  if (event.state === 'finished') await decorateRanked(roster, rows, event.seasonId);

  const active = rows.filter((r) => r.entry.status !== 'cancelled');
  const activeOrder = active.map((r) => r.entry.id);

  return {
    detail: {
      ...summary,
      participationDecoration,
      description: event.description,
      prizes: event.prizes.flatMap((prize) => (prize.name ? [{ name: prize.name }] : [])),
      bettingEnabled: event.bettingEnabled,
      formatOptions: event.formatOptions,
      publicRoster: event.publicRoster,
      roster,
      squads: squads.filter((squad) => squad.members.length > 0 || options.includeDrafts),
      photos,
      coverUrl: logoUrl(event.coverPath),
    },
    squadCodes: codes,
    privateSquads: allSquads,
    entries: active.map(({ entry }) => ({
      userId: entry.userId,
      squadId: entry.squadId,
      id: entry.id,
      life: entry.life,
      status: entry.status,
      position: activeOrder.indexOf(entry.id) + 1,
      waitlistPosition: waitlistPosition(states, entry.id),
      checkedIn: entry.checkedInAt !== null,
    })),
  };
}

/** 從共用的賽事資料挑出這位觀眾自己的報名，不再查資料庫 */
export function withViewer(base: EventDetailBase, viewerUserId: number | null): EventDetail {
  const mine = viewerUserId ? base.entries.filter((e) => e.userId === viewerUserId) : [];
  const myEntries = mine.map(({ userId: _, squadId: __, ...e }) => e);
  return { ...base.detail, myEntries, mySquad: mySquad(base, mine) };
}

function mySquad(base: EventDetailBase, mine: EventDetailBase['entries']): MySquad | null {
  const entry = mine.find((e) => e.squadId != null);
  if (!entry) return null;
  const squad = base.privateSquads.find((s) => s.id === entry.squadId);
  const joinCode = base.squadCodes.get(entry.squadId!);
  if (!squad || !joinCode) return null;
  const lineage = squad.originSquadId ?? squad.id;
  const timesEntered = base.privateSquads.filter((s) => (s.originSquadId ?? s.id) === lineage).length;
  const otherIds = new Set(mine.filter((e) => e.squadId != null && e.squadId !== squad.id).map((e) => e.squadId!));
  const otherSquads = base.privateSquads.filter((s) => otherIds.has(s.id));
  return { squadId: squad.id, squad, entryId: entry.id, isCaptain: squad.captainEntryId === entry.id, joinCode, timesEntered, otherSquads };
}

export async function getEventDetail(id: number, viewerUserId: number | null, options: { includeDrafts?: boolean } = {}): Promise<EventDetail> {
  return withViewer(await getEventDetailBase(id, options), viewerUserId);
}

/** 結束的賽事在前台顯示名次，名次列要套用頭像、頭像框、稱號與背景版 */
async function decorateRanked(roster: RosterEntry[], rows: Awaited<ReturnType<typeof eventEntries>>, seasonId: number | null): Promise<void> {
  const ranked = roster.filter((r) => r.status === 'confirmed' && r.finalRank !== null);
  if (ranked.length === 0) return;
  const rowById = new Map(rows.map((r) => [r.entry.id, r] as const));
  const userIds = [...new Set(ranked.map((r) => rowById.get(r.entryId)!.entry.userId))];
  const season = seasonId ?? (await currentSeason())?.id ?? null;
  const [people, titles, frames, customFrames, bars] = await Promise.all([
    db.select({ id: users.id, avatarUrl: users.avatarUrl, avatarPath: users.avatarPath }).from(users).where(inArray(users.id, userIds)),
    equippedTitles(userIds),
    season ? wornTeamFrameRanks(userIds, season) : new Map(),
    wornCustomFrameIds(userIds),
    wornRankingBars(userIds),
  ]);
  const avatars = new Map(people.map((p) => [p.id, avatarOf(p)] as const));
  for (const r of ranked) {
    const { entry } = rowById.get(r.entryId)!;
    Object.assign(r, {
      userId: entry.userId,
      points: entry.points,
      avatarUrl: avatars.get(entry.userId) ?? null,
      ...wornOf(titles, entry.userId),
      teamFrameRank: frames.get(entry.userId) ?? null,
      equippedFrameId: customFrames.get(entry.userId) ?? null,
      rankingBar: bars.get(entry.userId) ?? null,
    });
  }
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
    squadId: r.entry.squadId,
  }));
  const firstRound = await db.select({ player1: matches.player1EntryId, player2: matches.player2EntryId })
    .from(matches).where(and(eq(matches.eventId, id), eq(matches.stage, 'main'), eq(matches.round, 1), eq(matches.bracket, 'main')));
  const firstHeats = await db.select({ entryId: heatLanes.entryId })
    .from(heatLanes).innerJoin(heats, eq(heatLanes.heatId, heats.id)).where(and(eq(heats.eventId, id), eq(heats.round, 1)));
  const participantEntries = new Set(
    [...firstRound.flatMap((match) => [match.player1, match.player2]), ...firstHeats.map((lane) => lane.entryId)].filter((entryId) => entryId !== null),
  );
  // 團體賽籤表上只有各隊的代表報名，同隊已上場的隊員也算
  const playingSquads = new Set(rows.filter((row) => participantEntries.has(row.entry.id) && row.entry.squadId !== null).map((row) => row.entry.squadId));
  const playing = (row: (typeof rows)[number]) =>
    participantEntries.has(row.entry.id) || (row.entry.status === 'confirmed' && playingSquads.has(row.entry.squadId));
  const row = await getEventRow(id);
  // 一般賽事依命數（買命每條命各算一人），與完賽結算選用積分級距的人數一致；團體賽維持依人數
  const playingRows = rows.filter(playing);
  const participantCount = isTeamFormat(row.format) ? new Set(playingRows.map((r) => r.entry.userId)).size : playingRows.length;
  const squads = isTeamFormat(row.format) ? await listSquads(id, db, { withCodes: true }) : [];
  return {
    ...detail,
    squads,
    mySquad: null,
    participantCount,
    pointsRule: normalizePointsRule(row.pointsRule),
    avatarFrameId: row.avatarFrameId,
    customTitleId: row.customTitleId,
    rankingBarId: row.rankingBarId,
    entries: list,
  };
}

export async function lockEvent(tx: Executor, id: number): Promise<EventRow> {
  const [row] = await tx.select().from(events).where(eq(events.id, id)).for('update');
  if (!row) throw notFound('找不到這場賽事');
  return row;
}

export async function entriesByIds(ids: number[], ex: Executor = db) {
  if (ids.length === 0) return [];
  const rows = await ex
    .select({ id: entries.id, userId: entries.userId, life: entries.life, name: users.displayName, teamName: teams.name })
    .from(entries)
    .innerJoin(users, eq(entries.userId, users.id))
    .leftJoin(teams, eq(entries.teamId, teams.id))
    .where(inArray(entries.id, ids));
  return rows.map((r) => ({ ...r, name: lifeName(r.name, r.life) }));
}
