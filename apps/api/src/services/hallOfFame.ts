import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { aggregateTeams } from '@funplanet/domain';
import {
  BUILTIN_HALL_OF_FAME_FRAMES,
  DEFAULT_HALL_OF_FAME_FRAME_ID,
  HALL_OF_FAME_PLACEMENT_LABELS,
  type HallOfFameBoard,
  type HallOfFameCard,
  type HallOfFameCategory,
  type HallOfFameContributionRank,
  type HallOfFameDetail,
  type HallOfFameEntryInput,
  type HallOfFameFrameConfig,
  type HallOfFameFrameDefinition,
  type HallOfFamePlacement,
  type HallOfFamePlacing,
  type HallOfFamePrefill,
  type HallOfFameStaffEntry,
} from '@funplanet/shared';
import { and, asc, desc, eq, gte, inArray, isNull, ne } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import {
  entries,
  events,
  hallOfFameEntries,
  hallOfFameFrames,
  hallOfFamePeople,
  hallOfFamePlacings,
  hallOfFameSettings,
  seasons,
  teams,
  users,
} from '../db/schema.js';
import { env } from '../env.js';
import { badRequest, notFound } from '../http.js';
import { writeAudit } from './audit.js';
import { logoUrl } from './config.js';
import { avatarOf } from './members.js';
import { playerRankings, teamRankings } from './rankings.js';
import { seasonResults } from './seasonResults.js';

type EntryRow = typeof hallOfFameEntries.$inferSelect;
type FrameRow = typeof hallOfFameFrames.$inferSelect;

const uploadUrl = (file: string | null) => (file ? `/uploads/${file}` : null);

export async function removeUploads(files: (string | null | undefined)[]) {
  await Promise.all(files.filter((file): file is string => Boolean(file)).map((file) => unlink(path.join(env.uploadDir, file)).catch(() => {})));
}

/** 台北時間的日期 YYYY-MM-DD */
const taipeiDate = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(date);

// ─── 外框 ───────────────────────────────────────────────

function toFrameConfig(builtin: HallOfFameFrameDefinition | undefined, row: FrameRow | undefined): HallOfFameFrameConfig {
  const custom = Boolean(row?.staticPath);
  return {
    id: builtin?.id ?? row!.id,
    name: row?.name ?? builtin?.name ?? '名人堂外框',
    staticUrl: custom ? uploadUrl(row!.staticPath)! : builtin!.staticUrl,
    animatedUrl: custom ? uploadUrl(row!.animatedPath) : (builtin?.animatedUrl ?? null),
    // 換過圖就不知道新圖的輪廓，以完整正方形顯示，避免裁掉角落
    shape: custom ? 'square' : (builtin?.shape ?? 'square'),
    custom,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

/** 內建款式在前，後台新增的款式（有圖片的資料列）在後 */
export async function listHallOfFameFrames(ex: Executor = db): Promise<HallOfFameFrameConfig[]> {
  const rows = new Map((await ex.select().from(hallOfFameFrames)).map((row) => [row.id, row]));
  const builtins = BUILTIN_HALL_OF_FAME_FRAMES.map((frame) => toFrameConfig(frame, rows.get(frame.id)));
  const extras = [...rows.values()]
    .filter((row) => row.staticPath && !BUILTIN_HALL_OF_FAME_FRAMES.some((frame) => frame.id === row.id))
    .map((row) => toFrameConfig(undefined, row));
  return [...builtins, ...extras];
}

const publicFrame = ({ id, name, staticUrl, animatedUrl, shape }: HallOfFameFrameConfig): HallOfFameFrameDefinition => ({ id, name, staticUrl, animatedUrl, shape });

/** 項目指定的外框不存在時退回預設外框 */
function resolveFrameId(frames: HallOfFameFrameDefinition[], frameId: string | null): string {
  return frames.some((frame) => frame.id === frameId) ? frameId! : DEFAULT_HALL_OF_FAME_FRAME_ID;
}

/** 換外框圖片；assets 為 null 代表還原內建圖片 */
export async function updateHallOfFameFrame(staffId: number, frameId: string, assets: { staticPath: string; animatedPath: string | null } | null) {
  const builtin = BUILTIN_HALL_OF_FAME_FRAMES.find((frame) => frame.id === frameId);
  if (!builtin) throw notFound('找不到這個外框');
  return db.transaction(async (tx) => {
    await tx.insert(hallOfFameFrames).values({ id: frameId }).onConflictDoNothing();
    const [before] = await tx.select().from(hallOfFameFrames).where(eq(hallOfFameFrames.id, frameId)).for('update');
    const [after] = await tx
      .update(hallOfFameFrames)
      .set({ staticPath: assets?.staticPath ?? null, animatedPath: assets?.animatedPath ?? null, updatedAt: new Date() })
      .where(eq(hallOfFameFrames.id, frameId))
      .returning();
    const frame = toFrameConfig(builtin, after);
    await writeAudit(tx, {
      staffId, action: 'hall-of-fame-frame.update', entityType: 'hall-of-fame-frame', entityId: frameId,
      summary: assets ? `更換名人堂外框：${frame.name}` : `還原名人堂外框：${frame.name}`, payload: { before, after },
    });
    return { before: before!, frame };
  });
}

// ─── 背景 ───────────────────────────────────────────────

export async function hallOfFameBackground(ex: Executor = db): Promise<string | null> {
  const [row] = await ex.select().from(hallOfFameSettings);
  return uploadUrl(row?.backgroundPath ?? null);
}

/** 設定或移除背景；回傳舊檔名讓呼叫端刪檔 */
export async function setHallOfFameBackground(staffId: number, backgroundPath: string | null) {
  return db.transaction(async (tx) => {
    await tx.insert(hallOfFameSettings).values({ id: 1 }).onConflictDoNothing();
    const [before] = await tx.select().from(hallOfFameSettings).for('update');
    await tx.update(hallOfFameSettings).set({ backgroundPath, updatedAt: new Date() }).where(eq(hallOfFameSettings.id, 1));
    await writeAudit(tx, {
      staffId, action: 'hall-of-fame-background.update', entityType: 'hall-of-fame-background', entityId: '1',
      summary: backgroundPath ? '更換名人堂背景' : '移除名人堂背景', payload: { before: before?.backgroundPath ?? null, after: backgroundPath },
    });
    return { before: before?.backgroundPath ?? null, url: uploadUrl(backgroundPath) };
  });
}

// ─── 讀取 ───────────────────────────────────────────────

/** 一次讀出多個項目的名次、選手與戰隊，現有帳號與戰隊顯示目前的名字 */
async function loadPlacings(entryIds: number[], ex: Executor = db): Promise<Map<number, HallOfFamePlacing[]>> {
  const result = new Map<number, HallOfFamePlacing[]>();
  if (entryIds.length === 0) return result;
  const placings = await ex
    .select({ placing: hallOfFamePlacings, team: teams })
    .from(hallOfFamePlacings)
    .leftJoin(teams, eq(hallOfFamePlacings.teamId, teams.id))
    .where(inArray(hallOfFamePlacings.entryId, entryIds))
    .orderBy(asc(hallOfFamePlacings.placement), asc(hallOfFamePlacings.position));
  const people = placings.length
    ? await ex
      .select({ person: hallOfFamePeople, user: { displayName: users.displayName, avatarPath: users.avatarPath, avatarUrl: users.avatarUrl } })
      .from(hallOfFamePeople)
      .leftJoin(users, eq(hallOfFamePeople.userId, users.id))
      .where(inArray(hallOfFamePeople.placingId, placings.map((row) => row.placing.id)))
      .orderBy(asc(hallOfFamePeople.position))
    : [];
  const byPlacing = new Map<number, HallOfFamePlacing['people']>();
  for (const { person, user } of people) {
    const list = byPlacing.get(person.placingId) ?? [];
    list.push({
      userId: user ? person.userId : null,
      name: user?.displayName ?? person.name,
      avatarUrl: user ? avatarOf(user) : null,
      captain: person.captain,
      contributionRank: person.contributionRank as HallOfFameContributionRank | null,
    });
    byPlacing.set(person.placingId, list);
  }
  for (const { placing, team } of placings) {
    const list = result.get(placing.entryId) ?? [];
    const hasTeam = placing.teamId !== null || placing.teamName !== null;
    list.push({
      placement: placing.placement,
      team: hasTeam ? { id: team?.id ?? null, name: team?.name ?? placing.teamName ?? '', logoUrl: logoUrl(team?.logoPath ?? null) } : null,
      people: byPlacing.get(placing.id) ?? [],
    });
    result.set(placing.entryId, list);
  }
  return result;
}

/** 冠軍名稱：戰隊類別取隊名，個人類別取選手名 */
export function championOf(placings: HallOfFamePlacing[]): string {
  return placings
    .filter((placing) => placing.placement === 1)
    .flatMap((placing) => (placing.team ? [placing.team.name] : placing.people.map((person) => person.name)))
    .filter(Boolean)
    .join('、');
}

/**
 * 戰隊類別每個名次一頁：列出有填戰隊的名次，帶上隊名與那一頁的照片。
 * 照片選填：沒上傳時用該名次戰隊的頭像（冠軍會先沿用舊資料留下的主照片）。
 */
function cardPlacements(row: EntryRow, placings: HallOfFamePlacing[]): HallOfFameCard['placements'] {
  if (row.category !== 'team') return [];
  return ([1, 2, 3] as const).flatMap((placement) => {
    const teams = placings.filter((placing) => placing.placement === placement && placing.team).map((placing) => placing.team!);
    const names = teams.map((team) => team.name).filter(Boolean);
    if (names.length === 0) return [];
    const uploaded = row.placementPhotos[placement] ?? (placement === 1 ? row.photoPath : null);
    const logo = teams.find((team) => team.logoUrl)?.logoUrl ?? null;
    return [{ placement, teamName: names.join('、'), photoUrl: uploadUrl(uploaded) ?? logo }];
  });
}

function toCard(row: EntryRow, placings: HallOfFamePlacing[], frames: HallOfFameFrameDefinition[]): HallOfFameCard {
  const placements = cardPlacements(row, placings);
  // 代表照片：個人類別用主照片；戰隊類別用冠軍那一頁的照片（沒上傳時是冠軍戰隊頭像）
  const champion = placements.find((item) => item.placement === 1);
  return {
    placements,
    id: row.id,
    category: row.category,
    kind: row.kind,
    title: row.title,
    achievedOn: row.achievedOn,
    photoUrl: row.category === 'team' ? (champion?.photoUrl ?? uploadUrl(row.photoPath)) : uploadUrl(row.photoPath),
    frameId: resolveFrameId(frames, row.frameId),
    champion: championOf(placings),
  };
}

const newestFirst = [desc(hallOfFameEntries.achievedOn), desc(hallOfFameEntries.id)];

export async function hallOfFameBoard(category: HallOfFameCategory): Promise<HallOfFameBoard> {
  const [rows, frames, backgroundUrl] = await Promise.all([
    db.select().from(hallOfFameEntries)
      .where(and(eq(hallOfFameEntries.category, category), eq(hallOfFameEntries.published, true)))
      .orderBy(...newestFirst),
    listHallOfFameFrames().then((list) => list.map(publicFrame)),
    hallOfFameBackground(),
  ]);
  const placings = await loadPlacings(rows.map((row) => row.id));
  return { backgroundUrl, frames, entries: rows.map((row) => toCard(row, placings.get(row.id) ?? [], frames)) };
}

async function toStaffEntries(rows: EntryRow[], ex: Executor = db): Promise<HallOfFameStaffEntry[]> {
  if (rows.length === 0) return [];
  const eventIds = [...new Set(rows.map((row) => row.eventId).filter((id): id is number => id !== null))];
  const seasonIds = [...new Set(rows.map((row) => row.seasonId).filter((id): id is number => id !== null))];
  const [placings, frames, eventRows, seasonRows] = await Promise.all([
    loadPlacings(rows.map((row) => row.id), ex),
    listHallOfFameFrames(ex).then((list) => list.map(publicFrame)),
    eventIds.length ? ex.select({ id: events.id, name: events.name }).from(events).where(inArray(events.id, eventIds)) : [],
    seasonIds.length ? ex.select({ id: seasons.id, name: seasons.name }).from(seasons).where(inArray(seasons.id, seasonIds)) : [],
  ]);
  const eventById = new Map(eventRows.map((row) => [row.id, row]));
  const seasonById = new Map(seasonRows.map((row) => [row.id, row]));
  return rows.map((row) => {
    const list = placings.get(row.id) ?? [];
    const card = toCard(row, list, frames);
    const photos: HallOfFameDetail['placementPhotos'] = {};
    for (const [placement, file] of Object.entries(row.placementPhotos)) {
      if (file) photos[Number(placement) as HallOfFamePlacement] = uploadUrl(file)!;
    }
    return {
      ...card,
      description: row.description,
      event: row.eventId !== null ? (eventById.get(row.eventId) ?? null) : null,
      season: row.seasonId !== null ? (seasonById.get(row.seasonId) ?? null) : null,
      frame: frames.find((frame) => frame.id === card.frameId)!,
      placings: list,
      placementPhotos: photos,
      published: row.published,
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}

/** 達成日期在 since（YYYY-MM-DD）之後、已公開的項目，新的在前；投屏輪播用 */
export async function recentHallOfFame(since: string, limit: number): Promise<HallOfFameDetail[]> {
  const rows = await db
    .select()
    .from(hallOfFameEntries)
    .where(and(eq(hallOfFameEntries.published, true), gte(hallOfFameEntries.achievedOn, since)))
    .orderBy(...newestFirst)
    .limit(limit);
  return (await toStaffEntries(rows)).map(({ published: _published, updatedAt: _updatedAt, ...detail }) => detail);
}

/** 前台只看得到已公開的項目 */
export async function hallOfFameDetail(id: number): Promise<HallOfFameDetail> {
  const rows = await db.select().from(hallOfFameEntries).where(and(eq(hallOfFameEntries.id, id), eq(hallOfFameEntries.published, true)));
  const [entry] = await toStaffEntries(rows);
  if (!entry) throw notFound('找不到這個名人堂項目');
  const { published: _published, updatedAt: _updatedAt, ...detail } = entry;
  return detail;
}

export async function listStaffHallOfFame(): Promise<HallOfFameStaffEntry[]> {
  return toStaffEntries(await db.select().from(hallOfFameEntries).orderBy(...newestFirst));
}

export async function getStaffHallOfFame(id: number, ex: Executor = db): Promise<HallOfFameStaffEntry> {
  const [entry] = await toStaffEntries(await ex.select().from(hallOfFameEntries).where(eq(hallOfFameEntries.id, id)), ex);
  if (!entry) throw notFound('找不到這個名人堂項目');
  return entry;
}

// ─── 寫入 ───────────────────────────────────────────────

/** 檢查名次內容，回傳要寫入的資料列；會員與戰隊的名字在這裡補上快照 */
async function preparePlacings(ex: Executor, input: HallOfFameEntryInput) {
  const userIds = [...new Set(input.placings.flatMap((placing) => placing.people.map((person) => person.userId)).filter((id): id is number => typeof id === 'number'))];
  const teamIds = [...new Set(input.placings.map((placing) => placing.teamId).filter((id): id is number => typeof id === 'number'))];
  const [userRows, teamRows] = await Promise.all([
    userIds.length ? ex.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, userIds)) : [],
    teamIds.length ? ex.select({ id: teams.id, name: teams.name }).from(teams).where(inArray(teams.id, teamIds)) : [],
  ]);
  const userName = new Map(userRows.map((row) => [row.id, row.name]));
  const teamName = new Map(teamRows.map((row) => [row.id, row.name]));
  const missingUser = userIds.find((id) => !userName.has(id));
  if (missingUser) throw badRequest(`找不到會員 #${missingUser}`);
  const missingTeam = teamIds.find((id) => !teamName.has(id));
  if (missingTeam) throw badRequest(`找不到戰隊 #${missingTeam}`);

  // 名次由小到大，同名次保留輸入順序
  const ordered = input.placings.map((placing, index) => ({ placing, index })).sort((a, b) => a.placing.placement - b.placing.placement || a.index - b.index);
  return ordered.map(({ placing }) => {
    const label = `${placing.placement === 1 ? '冠軍' : placing.placement === 2 ? '亞軍' : '季軍'}`;
    const people = placing.people.map((person) => {
      const name = (person.userId ? userName.get(person.userId) : person.name?.trim()) ?? '';
      if (!name) throw badRequest(`${label}的選手要選擇會員或填寫名字`);
      return { userId: person.userId ?? null, name, captain: person.captain ?? false, contributionRank: person.contributionRank ?? null };
    });
    if (input.category === 'individual') {
      if (placing.teamId || placing.teamName?.trim()) throw badRequest('個人類別不能填寫戰隊');
      if (people.some((person) => person.captain || person.contributionRank)) throw badRequest('個人類別不能設定隊長或貢獻度名次');
      if (people.length !== 1) throw badRequest(`個人類別的${label}每列只能有一位選手`);
      return { placement: placing.placement, teamId: null, teamName: null, people };
    }
    const name = placing.teamId ? teamName.get(placing.teamId)! : placing.teamName?.trim();
    if (!name) throw badRequest(`戰隊類別的${label}要選擇戰隊或填寫隊名`);
    if (people.filter((person) => person.captain).length > 1) throw badRequest(`${label}戰隊只能有一位隊長`);
    const ranks = people.flatMap((person) => (person.contributionRank ? [person.contributionRank] : []));
    if (new Set(ranks).size !== ranks.length) throw badRequest(`${label}戰隊的貢獻度名次不能重複`);
    return { placement: placing.placement, teamId: placing.teamId ?? null, teamName: name, people };
  });
}

async function assertReferences(ex: Executor, input: HallOfFameEntryInput) {
  if (input.eventId !== null) {
    const [event] = await ex.select({ id: events.id }).from(events).where(eq(events.id, input.eventId));
    if (!event) throw badRequest('找不到這場賽事');
  }
  if (input.seasonId !== null) {
    const [season] = await ex.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, input.seasonId));
    if (!season) throw badRequest('找不到這個賽季');
  }
  if (input.frameId !== null && !(await listHallOfFameFrames(ex)).some((frame) => frame.id === input.frameId)) {
    throw badRequest('找不到這個外框');
  }
}

/** 公開前檢查：個人類別要有主照片；戰隊類別照片選填（沒有時用戰隊頭像） */
function assertPublishable(published: boolean, category: HallOfFameCategory, photoPath: string | null, placings: { placement: number }[]) {
  if (!published) return;
  if (category !== 'team' && !photoPath) throw badRequest('請先上傳照片再公開');
  if (!placings.some((placing) => placing.placement === 1)) throw badRequest('請至少填寫冠軍再公開');
}

async function writePlacings(ex: Executor, entryId: number, placings: Awaited<ReturnType<typeof preparePlacings>>) {
  await ex.delete(hallOfFamePlacings).where(eq(hallOfFamePlacings.entryId, entryId));
  if (placings.length === 0) return;
  const created = await ex
    .insert(hallOfFamePlacings)
    .values(placings.map((placing, position) => ({ entryId, placement: placing.placement, position, teamId: placing.teamId, teamName: placing.teamName })))
    .returning({ id: hallOfFamePlacings.id, position: hallOfFamePlacings.position });
  const people = created.flatMap((row) => placings[row.position]!.people.map((person, position) => ({ placingId: row.id, position, ...person })));
  if (people.length) await ex.insert(hallOfFamePeople).values(people);
}

const entryValues = (input: HallOfFameEntryInput) => ({
  category: input.category,
  kind: input.kind,
  title: input.title.trim(),
  achievedOn: input.achievedOn,
  eventId: input.eventId,
  seasonId: input.seasonId,
  frameId: input.frameId,
  description: input.description.trim(),
  published: input.published,
});

export async function createHallOfFameEntry(staffId: number, input: HallOfFameEntryInput): Promise<HallOfFameStaffEntry> {
  return db.transaction(async (tx) => {
    await assertReferences(tx, input);
    const placings = await preparePlacings(tx, input);
    assertPublishable(input.published, input.category, null, placings);
    const [row] = await tx.insert(hallOfFameEntries).values(entryValues(input)).returning();
    await writePlacings(tx, row!.id, placings);
    await writeAudit(tx, {
      staffId, action: 'hall-of-fame.create', entityType: 'hall-of-fame', entityId: String(row!.id),
      summary: `新增名人堂：${row!.title}`, payload: { entry: row, placings },
    });
    return getStaffHallOfFame(row!.id, tx);
  });
}

export async function updateHallOfFameEntry(staffId: number, id: number, input: HallOfFameEntryInput): Promise<HallOfFameStaffEntry> {
  const result = await db.transaction(async (tx) => {
    const [before] = await tx.select().from(hallOfFameEntries).where(eq(hallOfFameEntries.id, id)).for('update');
    if (!before) throw notFound('找不到這個名人堂項目');
    await assertReferences(tx, input);
    const placings = await preparePlacings(tx, input);
    // 獨照只保留仍有名次的部分；沒有名次的照片連同檔案一起移除
    const kept = new Set(placings.map((placing) => placing.placement));
    const placementPhotos: EntryRow['placementPhotos'] = {};
    const dropped: string[] = [];
    for (const [placement, file] of Object.entries(before.placementPhotos)) {
      if (!file) continue;
      if (kept.has(Number(placement) as HallOfFamePlacement)) placementPhotos[Number(placement) as HallOfFamePlacement] = file;
      else dropped.push(file);
    }
    assertPublishable(input.published, input.category, before.photoPath, placings);
    const [after] = await tx
      .update(hallOfFameEntries)
      .set({ ...entryValues(input), placementPhotos, updatedAt: new Date() })
      .where(eq(hallOfFameEntries.id, id))
      .returning();
    await writePlacings(tx, id, placings);
    await writeAudit(tx, {
      staffId, action: 'hall-of-fame.update', entityType: 'hall-of-fame', entityId: String(id),
      summary: `修改名人堂：${after!.title}`, payload: { before, after, placings },
    });
    return { entry: await getStaffHallOfFame(id, tx), dropped };
  });
  await removeUploads(result.dropped);
  return result.entry;
}

export async function deleteHallOfFameEntry(staffId: number, id: number) {
  const before = await db.transaction(async (tx) => {
    const [row] = await tx.delete(hallOfFameEntries).where(eq(hallOfFameEntries.id, id)).returning();
    if (!row) throw notFound('找不到這個名人堂項目');
    await writeAudit(tx, {
      staffId, action: 'hall-of-fame.delete', entityType: 'hall-of-fame', entityId: String(id),
      summary: `刪除名人堂：${row.title}`, payload: { entry: row },
    });
    return row;
  });
  await removeUploads([before.photoPath, ...Object.values(before.placementPhotos)]);
}

/**
 * 設定主照片（placement 為 null）或某名次的獨照；file 為 null 代表移除。
 * 回傳舊檔名讓呼叫端刪檔。公開中的項目不能移除主照片。
 */
export async function setHallOfFamePhoto(staffId: number, id: number, placement: HallOfFamePlacement | null, file: string | null) {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(hallOfFameEntries).where(eq(hallOfFameEntries.id, id)).for('update');
    if (!before) throw notFound('找不到這個名人堂項目');
    const team = before.category === 'team';
    let old: string | null;
    let photoPath = before.photoPath;
    const placementPhotos = { ...before.placementPhotos };
    if (placement === null) {
      // 戰隊類別沒有主照片，只能移除舊資料留下的主照片
      if (file && team) throw badRequest('戰隊項目不用主照片，請上傳冠亞季軍照片');
      old = before.photoPath;
      photoPath = file;
    } else {
      const [placing] = await tx.select({ id: hallOfFamePlacings.id }).from(hallOfFamePlacings)
        .where(and(eq(hallOfFamePlacings.entryId, id), eq(hallOfFamePlacings.placement, placement))).limit(1);
      if (file && !placing) throw badRequest(`請先填寫這個名次再上傳${team ? '照片' : '獨照'}`);
      old = before.placementPhotos[placement] ?? null;
      if (file) placementPhotos[placement] = file;
      else delete placementPhotos[placement];
    }
    if (before.published && !team && !photoPath) throw badRequest('公開中的項目不能移除照片，請先改為草稿');
    await tx.update(hallOfFameEntries).set({ photoPath, placementPhotos, updatedAt: new Date() }).where(eq(hallOfFameEntries.id, id));
    const label = placement === null ? '' : HALL_OF_FAME_PLACEMENT_LABELS[placement];
    const target = placement === null ? '照片' : `${label}${team ? '照片' : '獨照'}`;
    await writeAudit(tx, {
      staffId, action: 'hall-of-fame.photo', entityType: 'hall-of-fame', entityId: String(id),
      summary: `${file ? '更換' : '移除'}名人堂${target}：${before.title}`, payload: { placement, before: old, after: file },
    });
    return { old, entry: await getStaffHallOfFame(id, tx) };
  });
}

// ─── 從賽事或賽季帶入 ─────────────────────────────────────

async function prefillFromEvent(category: HallOfFameCategory, eventId: number): Promise<HallOfFamePrefill> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw notFound('找不到這場賽事');
  if (event.state !== 'finished') throw badRequest('賽事結束後才能帶入名次');
  const lives = await db
    .select({ userId: entries.userId, finalRank: entries.finalRank })
    .from(entries)
    .where(and(eq(entries.eventId, eventId), isNull(entries.cancelledAt), ne(entries.status, 'cancelled')));
  const participants = new Set(lives.map((life) => life.userId)).size;
  const base = { title: event.name, achievedOn: taipeiDate(event.startsAt), participants };

  if (category === 'individual') {
    // 買命的選手取最好的名次
    const best = new Map<number, number>();
    for (const life of lives) {
      if (life.finalRank === null || life.finalRank > 3) continue;
      best.set(life.userId, Math.min(best.get(life.userId) ?? Infinity, life.finalRank));
    }
    const people = await peopleById([...best.keys()]);
    const placings = [...best.entries()]
      .sort((a, b) => a[1] - b[1])
      .map(([userId, rank]) => ({ placement: rank as HallOfFamePlacement, team: null, people: [people.get(userId)!] }));
    return { ...base, placings };
  }

  if (!event.seasonId) throw badRequest('這場賽事沒有歸屬賽季，無法計算戰隊積分');
  const totals = aggregateTeams((await seasonResults({ seasonId: event.seasonId, game: event.game })).filter((result) => result.eventId === eventId));
  return { ...base, placings: await teamPlacings(totals.filter((team) => team.rank <= 3).map((team) => ({ teamId: team.teamId, rank: team.rank, members: team.members }))) };
}

async function prefillFromSeason(category: HallOfFameCategory, seasonId: number): Promise<HallOfFamePrefill> {
  const [season] = await db.select().from(seasons).where(eq(seasons.id, seasonId));
  if (!season) throw notFound('找不到這個賽季');
  const achievedOn = taipeiDate(season.endsAt);
  if (category === 'individual') {
    const leaders = (await playerRankings({ seasonId })).filter((row) => row.rank === 1);
    const people = await peopleById(leaders.map((row) => row.userId));
    return {
      title: `${season.name} 積分第一`,
      achievedOn,
      participants: null,
      placings: leaders.map((row) => ({ placement: 1, team: null, people: [people.get(row.userId)!] })),
    };
  }
  const ranked = (await teamRankings({ seasonId })).filter((team) => team.rank <= 3);
  return {
    title: `${season.name} 戰隊積分`,
    achievedOn,
    participants: null,
    placings: await teamPlacings(ranked.map((team) => ({ teamId: team.teamId, rank: team.rank, members: team.members }))),
  };
}

async function peopleById(ids: number[]) {
  const rows = ids.length
    ? await db.select({ id: users.id, name: users.displayName, avatarPath: users.avatarPath, avatarUrl: users.avatarUrl }).from(users).where(inArray(users.id, ids))
    : [];
  return new Map(rows.map((row) => [row.id, { userId: row.id, name: row.name, avatarUrl: avatarOf(row), captain: false, contributionRank: null } as HallOfFamePlacing['people'][number]]));
}

/** 戰隊名次：隊長排第一，接著全隊依貢獻度由高到低；貢獻度前三名（含隊長）標上名次 */
async function teamPlacings(ranked: { teamId: number; rank: number; members: { userId: number; points: number }[] }[]): Promise<HallOfFamePlacing[]> {
  const teamIds = ranked.map((team) => team.teamId);
  const teamRows = teamIds.length ? await db.select().from(teams).where(inArray(teams.id, teamIds)) : [];
  const teamById = new Map(teamRows.map((row) => [row.id, row]));
  const captainIds = teamRows.flatMap((row) => (row.captainUserId ? [row.captainUserId] : []));
  const people = await peopleById([...new Set([...captainIds, ...ranked.flatMap((team) => team.members.map((m) => m.userId))])]);
  return ranked
    .sort((a, b) => a.rank - b.rank)
    .map((team) => {
      const row = teamById.get(team.teamId);
      const captainId = row?.captainUserId ?? null;
      // members 已依貢獻度由高到低排序
      const topRank = new Map(team.members.slice(0, 3).map((member, index) => [member.userId, (index + 1) as HallOfFameContributionRank]));
      const ids = [...(captainId ? [captainId] : []), ...team.members.map((m) => m.userId).filter((id) => id !== captainId)];
      return {
        placement: team.rank as HallOfFamePlacement,
        team: { id: team.teamId, name: row?.name ?? '', logoUrl: logoUrl(row?.logoPath ?? null) },
        people: ids.flatMap((id) => {
          const person = people.get(id);
          return person ? [{ ...person, captain: id === captainId, contributionRank: topRank.get(id) ?? null }] : [];
        }),
      };
    });
}

export function hallOfFamePrefill(category: HallOfFameCategory, source: { eventId: number } | { seasonId: number }) {
  return 'eventId' in source ? prefillFromEvent(category, source.eventId) : prefillFromSeason(category, source.seasonId);
}
