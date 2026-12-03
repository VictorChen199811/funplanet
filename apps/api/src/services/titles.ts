import {
  challengeTitle,
  challengeTitleMilestoneId,
  evaluateTitles,
  findTitle,
  isSeasonTitleId,
  MIN_VALID_PARTICIPANTS,
  seasonTitles,
  TITLES,
  titleRef,
  titleTarget,
  type TitleDef,
  type TitleEventRecord,
  type TitleStats,
} from '@funplanet/domain';
import { CHALLENGE_ROLE_LABELS, type EarnedTitleRef, type TitleBoard, type UploadedTitleRef } from '@funplanet/shared';
import { and, asc, count, countDistinct, desc, eq, inArray, isNotNull, lte, max, or, sql } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { challengeMilestones, challenges, entries, events, heats, matches, scores, seasonPointAdjustments, seasons, teams, users, userTitles } from '../db/schema.js';
import { badRequest } from '../http.js';
import { getAvatarFrame } from './avatarFrames.js';
import { equipGrantedTitle, wornCustomTitleRefs } from './customTitles.js';
import type { NotificationInput } from './notify.js';

/**
 * 館主挑戰稱號：里程碑設了稱號名稱就有，一律四級。
 * all 為 false 時只列出還拿得到的：挑戰沒刪除、里程碑沒停用。
 */
async function challengeTitles(ex: Executor, filter: { milestoneIds?: number[]; all: boolean }): Promise<TitleDef[]> {
  if (filter.milestoneIds?.length === 0) return [];
  const conds = [isNotNull(challengeMilestones.titleName)];
  if (filter.milestoneIds) conds.push(inArray(challengeMilestones.id, filter.milestoneIds));
  const rows = await ex
    .select({
      id: challengeMilestones.id,
      titleName: challengeMilestones.titleName,
      wins: challengeMilestones.wins,
      disabled: challengeMilestones.disabled,
      role: challenges.role,
      name: challenges.name,
      deletedAt: challenges.deletedAt,
    })
    .from(challengeMilestones)
    .innerJoin(challenges, eq(challengeMilestones.challengeId, challenges.id))
    .where(and(...conds))
    .orderBy(asc(challenges.id), asc(challengeMilestones.wins), asc(challengeMilestones.id));
  return rows
    .filter((r) => filter.all || (!r.disabled && !r.deletedAt))
    .map((r) => challengeTitle({ milestoneId: r.id, titleName: r.titleName!, wins: r.wins, challengeLabel: `${CHALLENGE_ROLE_LABELS[r.role]}・${r.name}` }));
}

/** 全部稱號：固定的成就稱號，加上已開始賽季的紀念稱號（新的賽季排前面）與還拿得到的館主挑戰稱號 */
export async function titleCatalog(ex: Executor = db): Promise<TitleDef[]> {
  const [rows, challenge] = await Promise.all([
    ex
      .select({ id: seasons.id, name: seasons.name, titleShortName: seasons.titleShortName })
      .from(seasons)
      .where(lte(seasons.startsAt, new Date()))
      .orderBy(desc(seasons.startsAt), desc(seasons.id)),
    challengeTitles(ex, { all: false }),
  ]);
  return [...TITLES, ...rows.flatMap(seasonTitles), ...challenge];
}

/** 依 id 找稱號定義，包含賽季紀念稱號；找不到的不放進結果 */
export async function resolveTitles(ids: Iterable<string>, ex: Executor = db): Promise<Map<string, TitleDef>> {
  const found = new Map<string, TitleDef>();
  const seasonIds = new Set<number>();
  const milestoneIds = new Set<number>();
  for (const id of ids) {
    const def = findTitle(id);
    const milestoneId = challengeTitleMilestoneId(id);
    if (def) found.set(id, def);
    else if (isSeasonTitleId(id)) seasonIds.add(Number(id.split('-')[1]));
    else if (milestoneId !== null) milestoneIds.add(milestoneId);
  }
  // 已經取得的館主稱號，挑戰停用或刪除後仍可配戴
  for (const def of await challengeTitles(ex, { milestoneIds: [...milestoneIds], all: true })) found.set(def.id, def);
  if (seasonIds.size > 0) {
    const rows = await ex.select({ id: seasons.id, name: seasons.name, titleShortName: seasons.titleShortName }).from(seasons).where(inArray(seasons.id, [...seasonIds]));
    for (const def of rows.flatMap(seasonTitles)) found.set(def.id, def);
  }
  return found;
}

/** 從已結算的賽事整理稱號判定需要的資料；跨賽季累計 */
export async function titleStats(userIds: number[], ex: Executor = db): Promise<Map<number, TitleStats>> {
  const result = new Map<number, TitleStats>(userIds.map((id) => [id, { captain: false, events: [], teamPoints: [] }]));
  if (userIds.length === 0) return result;

  // 結算時每筆上場的報名都會寫入 points，名次範圍外的 finalRank 才會是 null
  const rows = await ex
    .select({
      userId: entries.userId,
      eventId: entries.eventId,
      teamId: entries.teamId,
      rank: entries.finalRank,
      points: entries.points,
      seasonId: events.seasonId,
      date: events.startsAt,
    })
    .from(entries)
    .innerJoin(events, eq(entries.eventId, events.id))
    .where(and(inArray(entries.userId, userIds), eq(events.state, 'finished'), isNotNull(events.finalizedAt), isNotNull(entries.points)));

  const eventIds = [...new Set(rows.map((r) => r.eventId))];
  const heads =
    eventIds.length === 0
      ? []
      : await ex
          .select({ eventId: entries.eventId, people: countDistinct(entries.userId) })
          .from(entries)
          .where(and(inArray(entries.eventId, eventIds), isNotNull(entries.points)))
          .groupBy(entries.eventId);
  const finishes =
    eventIds.length === 0
      ? []
      : await ex
          .select({ userId: entries.userId, eventId: entries.eventId, finish: scores.finish, n: count() })
          .from(scores)
          .innerJoin(entries, sql`coalesce(${scores.memberEntryId}, ${scores.entryId}) = ${entries.id}`)
          .where(and(inArray(entries.userId, userIds), inArray(entries.eventId, eventIds)))
          .groupBy(entries.userId, entries.eventId, scores.finish);
  // 結束時間取最後一場對戰（或分組）完成的時間，結算時間可能晚很多不準
  const endings =
    eventIds.length === 0
      ? []
      : await Promise.all([
          ex.select({ eventId: matches.eventId, at: max(matches.completedAt) }).from(matches).where(inArray(matches.eventId, eventIds)).groupBy(matches.eventId),
          ex.select({ eventId: heats.eventId, at: max(heats.completedAt) }).from(heats).where(inArray(heats.eventId, eventIds)).groupBy(heats.eventId),
        ]).then((sets) => sets.flat());
  const adjustments = await ex
    .select({ userId: seasonPointAdjustments.userId, teamId: seasonPointAdjustments.teamId, delta: seasonPointAdjustments.delta, at: seasonPointAdjustments.createdAt })
    .from(seasonPointAdjustments)
    .where(and(inArray(seasonPointAdjustments.userId, userIds), isNotNull(seasonPointAdjustments.teamId)));
  const captains = await captainIds(ex, userIds);

  const people = new Map(heads.map((h) => [h.eventId, h.people] as const));
  const endedAt = new Map<number, Date>();
  for (const e of endings) {
    if (!e.at) continue;
    const prev = endedAt.get(e.eventId);
    if (!prev || e.at > prev) endedAt.set(e.eventId, e.at);
  }
  const records = new Map<string, TitleEventRecord & { userId: number }>();
  for (const r of rows) {
    const key = `${r.userId}:${r.eventId}`;
    const record = records.get(key) ?? {
      userId: r.userId,
      eventId: r.eventId,
      seasonId: r.seasonId,
      date: r.date.toISOString(),
      participants: people.get(r.eventId) ?? 0,
      endedAt: endedAt.get(r.eventId)?.toISOString() ?? null,
      rank: null,
      finishes: {},
    };
    if (r.rank !== null && (record.rank === null || r.rank < record.rank)) record.rank = r.rank;
    records.set(key, record);
    if (r.teamId !== null && r.points) result.get(r.userId)!.teamPoints.push({ teamId: r.teamId, date: r.date.toISOString(), points: r.points });
  }
  for (const f of finishes) {
    const record = records.get(`${f.userId}:${f.eventId}`);
    if (record) record.finishes[f.finish] = (record.finishes[f.finish] ?? 0) + f.n;
  }
  for (const { userId, ...record } of records.values()) result.get(userId)!.events.push(record);
  for (const a of adjustments) result.get(a.userId)!.teamPoints.push({ teamId: a.teamId!, date: a.at.toISOString(), points: a.delta });
  for (const id of captains) result.get(id)!.captain = true;
  return result;
}

async function captainIds(ex: Executor, userIds: number[]): Promise<Set<number>> {
  if (userIds.length === 0) return new Set();
  const rows = await ex
    .select({ userId: teams.captainUserId })
    .from(teams)
    .where(and(inArray(teams.captainUserId, userIds), eq(teams.active, true)));
  return new Set(rows.map((r) => r.userId!));
}

export interface GrantedTitle {
  userId: number;
  titleId: string;
  /** 取得當下的稱號名稱，給通知用 */
  name: string;
  unlockedAt: Date;
}

/** 把已符合條件、還沒記錄的成就類稱號寫入解鎖紀錄，回傳這次新取得的 */
export async function grantTitles(ex: Executor, userIds: number[]): Promise<GrantedTitle[]> {
  const [stats, catalog] = await Promise.all([titleStats(userIds, ex), titleCatalog(ex)]);
  const names = new Map(catalog.map((def) => [def.id, def.name] as const));
  const rows: Omit<GrantedTitle, 'name'>[] = [];
  for (const [userId, s] of stats) {
    for (const p of evaluateTitles(s, catalog)) {
      if (p.unlocked && p.unlockedAt) rows.push({ userId, titleId: p.id, unlockedAt: new Date(p.unlockedAt) });
    }
  }
  if (rows.length === 0) return [];
  const inserted = await ex
    .insert(userTitles)
    .values(rows)
    .onConflictDoNothing()
    .returning({ userId: userTitles.userId, titleId: userTitles.titleId, unlockedAt: userTitles.unlockedAt });
  return inserted.map((row) => ({ ...row, name: names.get(row.titleId) ?? row.titleId }));
}

/** 每人一則通知，一次取得多個稱號時合在一起 */
export function titleNotices(granted: GrantedTitle[]): NotificationInput[] {
  const byUser = new Map<number, string[]>();
  for (const g of granted) byUser.set(g.userId, [...(byUser.get(g.userId) ?? []), g.name]);
  return [...byUser].map(([userId, names]) => ({
    userId,
    title: '取得新稱號',
    body: `你取得了${names.map((n) => `「${n}」`).join('')}。到稱號頁配戴，排名上你的名字旁就會出現。`,
    eventId: null,
    url: '/titles',
  }));
}

/** 啟動時補上漏記的解鎖紀錄，例如舊賽事或新增的稱號；不發通知 */
export async function backfillTitles(): Promise<number> {
  const [played, adjusted] = await Promise.all([
    db.selectDistinct({ id: entries.userId }).from(entries).where(isNotNull(entries.points)),
    db.selectDistinct({ id: seasonPointAdjustments.userId }).from(seasonPointAdjustments).where(isNotNull(seasonPointAdjustments.teamId)),
  ]);
  const ids = [...new Set([...played, ...adjusted].map((r) => r.id))];
  let granted = 0;
  for (let i = 0; i < ids.length; i += 200) granted += (await grantTitles(db, ids.slice(i, i + 200))).length;
  return granted;
}

/** 選手目前持有的稱號：解鎖紀錄加上現任職務 */
async function heldTitles(userIds: number[], ex: Executor = db): Promise<Map<number, Map<string, Date | null>>> {
  const held = new Map<number, Map<string, Date | null>>(userIds.map((id) => [id, new Map()]));
  if (userIds.length === 0) return held;
  const rows = await ex.select().from(userTitles).where(inArray(userTitles.userId, userIds));
  for (const r of rows) held.get(r.userId)!.set(r.titleId, r.unlockedAt);
  for (const id of await captainIds(ex, userIds)) held.get(id)!.set('captain', null);
  return held;
}

async function holderCounts(): Promise<Map<string, number>> {
  const [rows, [captains]] = await Promise.all([
    db.select({ titleId: userTitles.titleId, n: count() }).from(userTitles).groupBy(userTitles.titleId),
    db.select({ n: countDistinct(teams.captainUserId) }).from(teams).where(and(eq(teams.active, true), isNotNull(teams.captainUserId))),
  ]);
  const counts = new Map(rows.map((r) => [r.titleId, r.n] as const));
  counts.set('captain', captains?.n ?? 0);
  return counts;
}

export async function titleBoard(userId: number | null): Promise<TitleBoard> {
  if (userId) await grantTitles(db, [userId]);
  const catalog = await titleCatalog();
  const [progress, held, holders, equipped] = await Promise.all([
    userId ? titleStats([userId]).then((s) => evaluateTitles(s.get(userId)!, catalog)) : null,
    userId ? heldTitles([userId]).then((h) => h.get(userId)!) : null,
    holderCounts(),
    userId ? equippedTitles([userId]).then((e) => e.get(userId)?.title) : undefined,
  ]);
  const byId = new Map(progress?.map((p) => [p.id, p] as const));
  // 已經取得、但挑戰後來停用或刪除的館主稱號，目錄不列，持有人仍要看得到才能配戴
  const listed = new Set(catalog.map((def) => def.id));
  const kept = [...(held?.keys() ?? [])].filter((id) => !listed.has(id) && challengeTitleMilestoneId(id) !== null);
  if (kept.length > 0) catalog.push(...(await resolveTitles(kept)).values());
  return {
    minParticipants: MIN_VALID_PARTICIPANTS,
    signedIn: userId !== null,
    equippedId: equipped?.id ?? null,
    titles: catalog.map((def) => {
      const target = titleTarget(def.rule);
      const unlocked = held?.has(def.id) ?? false;
      return {
        ...titleRef(def),
        description: def.description,
        target,
        current: progress ? (unlocked ? target : (byId.get(def.id)?.current ?? 0)) : null,
        unlocked,
        unlockedAt: held?.get(def.id)?.toISOString() ?? null,
        holders: holders.get(def.id) ?? 0,
      };
    }),
  };
}

/** 選手同時配戴的成就稱號、裝飾稱號與成就頭像框，三者各自設定；沒有配戴或目前不能顯示時為 null */
export interface WornTitles {
  title: EarnedTitleRef | null;
  decorationTitle: UploadedTitleRef | null;
  titleFrameId: string | null;
}

export function wornOf(worn: Map<number, WornTitles>, userId: number | null | undefined): WornTitles {
  return (userId != null ? worn.get(userId) : undefined) ?? { title: null, decorationTitle: null, titleFrameId: null };
}

/** 選手配戴中、而且目前仍可顯示的稱號；已卸任的職務稱號與停用的管理員稱號略過 */
export async function equippedTitles(userIds: number[]): Promise<Map<number, WornTitles>> {
  const shown = new Map<number, WornTitles>();
  if (userIds.length === 0) return shown;
  const wearing = await db
    .select({ id: users.id, titleId: users.equippedTitleId, decorationId: users.equippedDecorationTitleId, frameId: users.equippedTitleFrameId })
    .from(users)
    .where(and(inArray(users.id, userIds), or(isNotNull(users.equippedTitleId), isNotNull(users.equippedDecorationTitleId), isNotNull(users.equippedTitleFrameId))));
  if (wearing.length === 0) return shown;
  const defs = await resolveTitles(wearing.flatMap((row) => [row.titleId, row.frameId].filter((id): id is string => id !== null)));
  const builtin = wearing.filter((row) => (row.titleId && defs.has(row.titleId)) || (row.frameId && findTitle(row.frameId)));
  const decorated = wearing.filter((row) => row.decorationId);
  const [held, granted] = await Promise.all([
    heldTitles(builtin.map((row) => row.id)),
    wornCustomTitleRefs(decorated.map((row) => ({ userId: row.id, titleId: row.decorationId! }))),
  ]);
  const slot = (userId: number) => {
    let worn = shown.get(userId);
    if (!worn) shown.set(userId, (worn = { title: null, decorationTitle: null, titleFrameId: null }));
    return worn;
  };
  for (const row of builtin) {
    const owned = held.get(row.id)!;
    const def = row.titleId ? defs.get(row.titleId) : undefined;
    if (def && owned.has(def.id)) slot(row.id).title = titleRef(def);
    if (row.frameId && owned.has(row.frameId)) slot(row.id).titleFrameId = row.frameId;
  }
  for (const [userId, title] of granted) slot(userId).decorationTitle = title;
  return shown;
}

export type TitleSlot = 'achievement' | 'decoration';

/** 配戴或取下一種稱號；另一種稱號與頭像框不受影響。取下時用 slot 指定哪一種。 */
export async function equipTitle(userId: number, titleId: string | null, slot: TitleSlot = 'achievement') {
  if (titleId !== null && !(await resolveTitles([titleId])).has(titleId)) return equipGrantedTitle(userId, titleId);
  if (titleId === null && slot === 'decoration') {
    const [updated] = await db.update(users).set({ equippedDecorationTitleId: null }).where(eq(users.id, userId)).returning();
    return updated!;
  }
  if (titleId !== null) {
    await grantTitles(db, [userId]);
    if (!(await heldTitles([userId])).get(userId)!.has(titleId)) throw badRequest('還沒取得這個稱號');
  }
  const [updated] = await db.update(users).set({ equippedTitleId: titleId }).where(eq(users.id, userId)).returning();
  return updated!;
}

/** 套用或取下成就頭像框；成就稱號不受影響。賽季紀念稱號沒有頭像框。套用時改用這個框，所以一併卸下自訂框與戰隊框。 */
export async function equipTitleFrame(userId: number, titleId: string | null) {
  if (titleId !== null) {
    if (!findTitle(titleId)) throw badRequest('找不到這個成就頭像框');
    if (!(await getAvatarFrame(titleId)).enabled) throw badRequest('這個頭像框目前無法配戴');
    await grantTitles(db, [userId]);
    if (!(await heldTitles([userId])).get(userId)!.has(titleId)) throw badRequest('還沒取得這個頭像框');
  }
  const [updated] = await db
    .update(users)
    .set(titleId === null ? { equippedTitleFrameId: null } : { equippedTitleFrameId: titleId, equippedFrameId: null, teamFrame: false })
    .where(eq(users.id, userId))
    .returning();
  return updated!;
}
