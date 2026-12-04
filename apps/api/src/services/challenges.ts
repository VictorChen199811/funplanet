import { challengeTitleId, rankChallengers, reachedMilestones } from '@funplanet/domain';
import {
  CHALLENGE_ROLE_LABELS,
  CHALLENGE_TITLE_MAX,
  DECORATION_KIND_LABELS,
  KEEPER_UNDO_MINUTES,
  describeChallengeReward,
  isFullStaff,
  type ChallengeKeeper,
  type ChallengeAttemptView,
  type ChallengeCard,
  type ChallengeInput,
  type ChallengeLadder,
  type ChallengeLog,
  type ChallengeMilestone,
  type ChallengeMilestoneInput,
  type ChallengeProgress,
  type ChallengeRecordResult,
  type ChallengeRewardLine,
  type ChallengeSummary,
  type PlayerChallenge,
  type StaffChallenge,
  type StaffChallengeAttempt,
  type StaffChallengeMilestone,
  type StaffChallengePlayer,
} from '@funplanet/shared';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db, type Executor, type Tx } from '../db/client.js';
import type { StaffUser } from '../auth/session.js';
import { challengeAttempts, challengeKeepers, challengeMilestones, challengeRewards, challenges, oauthAccounts, products, redemptions, staffAccounts, teams, users, userTitles } from '../db/schema.js';
import { badRequest, conflict, forbidden, notFound } from '../http.js';
import { writeAudit } from './audit.js';
import { logoUrl } from './config.js';
import { giveDecoration, loadDecoration } from './eventDecorations.js';
import { createNotifications, sendPush, type NotificationInput } from './notify.js';
import { applyPoints } from './rewards.js';
import { withPeople } from './staffBoards.js';

type ChallengeRow = typeof challenges.$inferSelect;
type MilestoneRow = typeof challengeMilestones.$inferSelect;

const live = isNull(challengeAttempts.deletedAt);

/* ---------- 讀取 ---------- */

async function challengeRow(ex: Executor, id: number, lock = false): Promise<ChallengeRow> {
  const q = ex.select().from(challenges).where(and(eq(challenges.id, id), isNull(challenges.deletedAt)));
  const [row] = lock ? await q.for('update') : await q;
  if (!row) throw notFound('找不到這個挑戰');
  return row;
}

/** 啟用、而且在開始與結束時間之內 */
export function challengeOpen(c: Pick<ChallengeRow, 'active' | 'startsAt' | 'endsAt' | 'deletedAt'>, at = new Date()): boolean {
  return c.active && !c.deletedAt && (!c.startsAt || c.startsAt <= at) && (!c.endsAt || at < c.endsAt);
}

/** 補上裝飾目前的名稱與圖片、商品名稱、已發人數 */
async function milestoneViews(ex: Executor, rows: MilestoneRow[]): Promise<StaffChallengeMilestone[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((m) => m.id);
  const productIds = [...new Set(rows.map((m) => m.productId).filter((id): id is number => id !== null))];
  const [holders, items] = await Promise.all([
    ex
      .select({ milestoneId: challengeRewards.milestoneId, n: sql<number>`count(*)::int` })
      .from(challengeRewards)
      .where(inArray(challengeRewards.milestoneId, ids))
      .groupBy(challengeRewards.milestoneId),
    productIds.length ? ex.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, productIds)) : Promise.resolve([]),
  ]);
  const held = new Map(holders.map((h) => [h.milestoneId, h.n] as const));
  const names = new Map(items.map((p) => [p.id, p.name] as const));
  const decorations = new Map<string, Awaited<ReturnType<typeof loadDecoration>>>();
  for (const m of rows) {
    if (!m.decorationKind || !m.decorationId) continue;
    const key = `${m.decorationKind}:${m.decorationId}`;
    if (!decorations.has(key)) decorations.set(key, await loadDecoration(ex, m.decorationKind, m.decorationId));
  }
  return rows
    .map((m) => {
      const d = m.decorationKind && m.decorationId ? decorations.get(`${m.decorationKind}:${m.decorationId}`) : undefined;
      return {
        id: m.id,
        wins: m.wins,
        points: m.points,
        titleName: m.titleName,
        decoration:
          m.decorationKind && m.decorationId
            ? { kind: m.decorationKind, id: m.decorationId, name: d?.name ?? m.decorationName ?? m.decorationId, staticUrl: d?.staticUrl ?? null }
            : null,
        product: m.productId !== null ? { id: m.productId, name: names.get(m.productId) ?? '' } : null,
        holders: held.get(m.id) ?? 0,
        disabled: m.disabled,
      };
    })
    .sort((a, b) => a.wins - b.wins || a.id - b.id);
}

async function milestonesOf(ex: Executor, challengeIds: number[]): Promise<Map<number, StaffChallengeMilestone[]>> {
  const out = new Map<number, StaffChallengeMilestone[]>();
  if (challengeIds.length === 0) return out;
  const rows = await ex.select().from(challengeMilestones).where(inArray(challengeMilestones.challengeId, challengeIds));
  for (const id of challengeIds) out.set(id, await milestoneViews(ex, rows.filter((m) => m.challengeId === id)));
  return out;
}

async function totalsOf(ex: Executor, challengeIds: number[]) {
  if (challengeIds.length === 0) return new Map<number, { challengers: number; defeats: number }>();
  const rows = await ex
    .select({
      challengeId: challengeAttempts.challengeId,
      challengers: sql<number>`count(distinct ${challengeAttempts.userId})::int`,
      defeats: sql<number>`count(*) filter (where ${challengeAttempts.won})::int`,
    })
    .from(challengeAttempts)
    .where(and(inArray(challengeAttempts.challengeId, challengeIds), live))
    .groupBy(challengeAttempts.challengeId);
  return new Map(rows.map((r) => [r.challengeId, r] as const));
}

async function keepersOf(ex: Executor, challengeIds: number[]): Promise<Map<number, ChallengeKeeper[]>> {
  const out = new Map<number, ChallengeKeeper[]>();
  if (challengeIds.length === 0) return out;
  const rows = await ex
    .select({ challengeId: challengeKeepers.challengeId, staffId: staffAccounts.id, displayName: staffAccounts.displayName, role: staffAccounts.role })
    .from(challengeKeepers)
    .innerJoin(staffAccounts, eq(challengeKeepers.staffId, staffAccounts.id))
    .where(and(inArray(challengeKeepers.challengeId, challengeIds), isNull(staffAccounts.deletedAt)))
    .orderBy(asc(staffAccounts.id));
  for (const { challengeId, ...k } of rows) out.set(challengeId, [...(out.get(challengeId) ?? []), k]);
  return out;
}

const publicMilestone = ({ disabled: _disabled, ...m }: StaffChallengeMilestone): ChallengeMilestone => m;

async function summaries(ex: Executor, rows: ChallengeRow[]): Promise<Map<number, StaffChallenge>> {
  const ids = rows.map((c) => c.id);
  const [miles, totals, keepers] = await Promise.all([milestonesOf(ex, ids), totalsOf(ex, ids), keepersOf(ex, ids)]);
  return new Map(
    rows.map((c) => [
      c.id,
      {
        id: c.id,
        role: c.role,
        name: c.name,
        description: c.description,
        imageUrl: logoUrl(c.imagePath),
        startsAt: c.startsAt?.toISOString() ?? null,
        endsAt: c.endsAt?.toISOString() ?? null,
        entryFee: c.entryFee,
        milestones: miles.get(c.id) ?? [],
        challengers: totals.get(c.id)?.challengers ?? 0,
        defeats: totals.get(c.id)?.defeats ?? 0,
        active: c.active,
        keepers: keepers.get(c.id) ?? [],
        showOnPlayer: c.showOnPlayer,
        createdAt: c.createdAt.toISOString(),
      },
    ]),
  );
}

function toSummary(c: StaffChallenge): ChallengeSummary {
  return {
    id: c.id,
    role: c.role,
    name: c.name,
    description: c.description,
    imageUrl: c.imageUrl,
    startsAt: c.startsAt,
    endsAt: c.endsAt,
    entryFee: c.entryFee,
    milestones: c.milestones.filter((m) => !m.disabled).map(publicMilestone),
    challengers: c.challengers,
    defeats: c.defeats,
  };
}

/** 每位挑戰過的人的勝場與挑戰次數（不含已刪除的紀錄） */
async function talliesOf(ex: Executor, challengeId: number) {
  return ex
    .select({
      userId: challengeAttempts.userId,
      wins: sql<number>`count(*) filter (where ${challengeAttempts.won})::int`,
      tries: sql<number>`count(*)::int`,
    })
    .from(challengeAttempts)
    .where(and(eq(challengeAttempts.challengeId, challengeId), live))
    .groupBy(challengeAttempts.userId);
}

async function claimedOf(ex: Executor, challengeId: number, userId: number): Promise<number[]> {
  const rows = await ex
    .select({ milestoneId: challengeRewards.milestoneId })
    .from(challengeRewards)
    .where(and(eq(challengeRewards.challengeId, challengeId), eq(challengeRewards.userId, userId)));
  return rows.map((r) => r.milestoneId);
}

async function progressOf(ex: Executor, challengeId: number, userId: number): Promise<ChallengeProgress> {
  const [ranked, claimedMilestoneIds] = await Promise.all([talliesOf(ex, challengeId).then(rankChallengers), claimedOf(ex, challengeId, userId)]);
  const mine = ranked.find((r) => r.userId === userId);
  return { wins: mine?.wins ?? 0, losses: mine ? mine.tries - mine.wins : 0, rank: mine?.rank ?? null, claimedMilestoneIds };
}

/** 選手端看得到的挑戰：啟用中、已開始、還沒結束 */
async function openChallenges(at = new Date()): Promise<ChallengeRow[]> {
  const rows = await db
    .select()
    .from(challenges)
    .where(and(isNull(challenges.deletedAt), eq(challenges.active, true)))
    .orderBy(asc(challenges.sortOrder), asc(challenges.id));
  return rows.filter((c) => challengeOpen(c, at));
}

/** 挑戰列表；登記勝負的工作人員和選手看到的是同一份 */
export async function listChallenges(userId: number | null): Promise<ChallengeCard[]> {
  const rows = await openChallenges();
  const views = await summaries(db, rows);
  return Promise.all(
    rows.map(async (c) => ({
      ...toSummary(views.get(c.id)!),
      progress: userId ? await progressOf(db, c.id, userId) : null,
    })),
  );
}

/** 選手端單一挑戰：已結束或停用的挑戰仍可以看挑戰榜和自己的紀錄 */
async function visibleChallenge(id: number): Promise<ChallengeSummary> {
  const c = await challengeRow(db, id);
  return toSummary((await summaries(db, [c])).get(c.id)!);
}

export async function challengeLadder(id: number): Promise<ChallengeLadder> {
  const challenge = await visibleChallenge(id);
  const ranked = rankChallengers(await talliesOf(db, id));
  const reached = await db
    .select({ userId: challengeRewards.userId, wins: sql<number>`max(${challengeMilestones.wins})::int` })
    .from(challengeRewards)
    .innerJoin(challengeMilestones, eq(challengeRewards.milestoneId, challengeMilestones.id))
    .where(eq(challengeRewards.challengeId, id))
    .groupBy(challengeRewards.userId);
  const top = new Map(reached.map((r) => [r.userId, r.wins] as const));
  const rows = await withPeople(ranked.map((r) => ({ userId: r.userId, rank: r.rank, points: r.wins, tries: r.tries, reached: top.get(r.userId) ?? 0 })));
  return { challenge, rows };
}

async function rewardLinesByAttempt(ex: Executor, attemptIds: number[]): Promise<Map<number, ChallengeRewardLine[]>> {
  const out = new Map<number, ChallengeRewardLine[]>();
  if (attemptIds.length === 0) return out;
  const rows = await ex
    .select({ attemptId: challengeRewards.attemptId, milestoneId: challengeRewards.milestoneId, wins: challengeMilestones.wins, label: challengeRewards.label })
    .from(challengeRewards)
    .innerJoin(challengeMilestones, eq(challengeRewards.milestoneId, challengeMilestones.id))
    .where(inArray(challengeRewards.attemptId, attemptIds))
    .orderBy(asc(challengeMilestones.wins));
  for (const r of rows) {
    const list = out.get(r.attemptId!) ?? [];
    list.push({ milestoneId: r.milestoneId, wins: r.wins, label: r.label });
    out.set(r.attemptId!, list);
  }
  return out;
}

export async function challengeLog(id: number, userId: number): Promise<ChallengeLog> {
  const challenge = await visibleChallenge(id);
  const [progress, rows] = await Promise.all([
    progressOf(db, id, userId),
    db
      .select({ id: challengeAttempts.id, won: challengeAttempts.won, createdAt: challengeAttempts.createdAt })
      .from(challengeAttempts)
      .where(and(eq(challengeAttempts.challengeId, id), eq(challengeAttempts.userId, userId), live))
      .orderBy(asc(challengeAttempts.createdAt), asc(challengeAttempts.id)),
  ]);
  const rewards = await rewardLinesByAttempt(db, rows.map((r) => r.id));
  let wins = 0;
  const attempts: ChallengeAttemptView[] = rows.map((r) => ({
    id: r.id,
    won: r.won,
    nth: r.won ? ++wins : null,
    createdAt: r.createdAt.toISOString(),
    rewards: rewards.get(r.id) ?? [],
  }));
  return { challenge, progress, attempts: attempts.reverse() };
}

/** 選手簡介頁：挑戰過、而且挑戰設為顯示在選手頁的 */
export async function playerChallenges(userId: number): Promise<PlayerChallenge[]> {
  const rows = await db
    .selectDistinct({ c: challenges })
    .from(challenges)
    .innerJoin(challengeAttempts, and(eq(challengeAttempts.challengeId, challenges.id), eq(challengeAttempts.userId, userId), live))
    .where(and(isNull(challenges.deletedAt), eq(challenges.showOnPlayer, true)));
  const list = rows.map((r) => r.c).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const miles = await milestonesOf(
    db,
    list.map((c) => c.id),
  );
  return Promise.all(
    list.map(async (c) => {
      const p = await progressOf(db, c.id, userId);
      const enabled = (miles.get(c.id) ?? []).filter((m) => !m.disabled);
      return {
        challengeId: c.id,
        role: c.role,
        name: c.name,
        imageUrl: logoUrl(c.imagePath),
        wins: p.wins,
        losses: p.losses,
        rank: p.rank,
        goal: enabled.at(-1)?.wins ?? 0,
      };
    }),
  );
}

/* ---------- 工作台：挑戰與里程碑 ---------- */

/* ---------- 館主帳號 ---------- */

/** 工作人員以上可以登記所有挑戰；裁判與館主只能登記被指定的挑戰 */
const recordsAll = (staff: Pick<StaffUser, 'role'>) => isFullStaff(staff);

/** 這個帳號被指定為館主的挑戰（不含已刪除的挑戰） */
export async function keeperChallengeIds(staffId: number): Promise<number[]> {
  const rows = await db
    .select({ id: challengeKeepers.challengeId })
    .from(challengeKeepers)
    .innerJoin(challenges, eq(challengeKeepers.challengeId, challenges.id))
    .where(and(eq(challengeKeepers.staffId, staffId), isNull(challenges.deletedAt)))
    .orderBy(asc(challengeKeepers.challengeId));
  return rows.map((r) => r.id);
}

/** 確認這個帳號可以登記、查詢這個挑戰的勝負 */
export async function assertCanRecord(staff: StaffUser, challengeId: number) {
  if (recordsAll(staff)) return;
  if (!(await keeperChallengeIds(staff.id)).includes(challengeId)) throw forbidden('這個帳號沒有被指定為這個挑戰的館主，請洽管理員');
}

/** 管理員指定館主：整份名單一次換掉 */
export async function setKeepers(staffId: number, challengeId: number, staffIds: number[]) {
  const wanted = [...new Set(staffIds)];
  await db.transaction(async (tx) => {
    const c = await challengeRow(tx, challengeId, true);
    const accounts = wanted.length
      ? await tx
          .select({ id: staffAccounts.id, displayName: staffAccounts.displayName })
          .from(staffAccounts)
          .where(and(inArray(staffAccounts.id, wanted), isNull(staffAccounts.deletedAt)))
      : [];
    if (accounts.length !== wanted.length) throw badRequest('找不到其中一個工作人員帳號，請重新整理後再試');
    const before = (await keepersOf(tx, [c.id])).get(c.id) ?? [];
    await tx.delete(challengeKeepers).where(eq(challengeKeepers.challengeId, c.id));
    if (wanted.length) await tx.insert(challengeKeepers).values(wanted.map((id) => ({ challengeId: c.id, staffId: id, createdByStaffId: staffId })));
    const names = (list: { displayName: string }[]) => (list.length ? list.map((k) => k.displayName).join('、') : '（無）');
    await writeAudit(tx, {
      staffId,
      action: 'challenge.keepers.update',
      entityType: 'challenge',
      entityId: String(c.id),
      summary: `${roleName(c)}的館主帳號：${names(before)} → ${names(accounts)}`,
      payload: { before: before.map((k) => k.staffId), after: wanted },
    });
  });
}

/* ---------- 工作台：挑戰列表 ---------- */

/** 裁判與館主只看得到自己負責的挑戰 */
export async function listStaffChallenges(staff: StaffUser): Promise<StaffChallenge[]> {
  const mine = recordsAll(staff) ? null : await keeperChallengeIds(staff.id);
  if (mine?.length === 0) return [];
  const rows = await db
    .select()
    .from(challenges)
    .where(and(isNull(challenges.deletedAt), mine ? inArray(challenges.id, mine) : undefined))
    .orderBy(asc(challenges.sortOrder), asc(challenges.id));
  const views = await summaries(db, rows);
  return rows.map((c) => views.get(c.id)!);
}

export async function staffChallenge(id: number): Promise<StaffChallenge> {
  const c = await challengeRow(db, id);
  return (await summaries(db, [c])).get(c.id)!;
}

function checkWindow(startsAt: Date | null, endsAt: Date | null) {
  if (startsAt && endsAt && endsAt <= startsAt) throw badRequest('結束時間必須晚於開始時間');
}

export interface ChallengeRowInput extends Omit<ChallengeInput, 'startsAt' | 'endsAt'> {
  startsAt: Date | null;
  endsAt: Date | null;
}

const challengeAudit = (c: ChallengeRow) => ({
  role: c.role,
  name: c.name,
  description: c.description,
  imagePath: c.imagePath,
  startsAt: c.startsAt?.toISOString() ?? null,
  endsAt: c.endsAt?.toISOString() ?? null,
  active: c.active,
  showOnPlayer: c.showOnPlayer,
  entryFee: c.entryFee,
});

const roleName = (c: Pick<ChallengeRow, 'role' | 'name'>) => `${CHALLENGE_ROLE_LABELS[c.role]}「${c.name}」`;

export async function createChallenge(staffId: number, input: ChallengeRowInput): Promise<ChallengeRow> {
  checkWindow(input.startsAt, input.endsAt);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(challenges)
      // 新的挑戰排在最後面
      .values({ ...input, createdByStaffId: staffId, sortOrder: sql`(select coalesce(max(${challenges.sortOrder}), 0) + 1 from ${challenges})` })
      .returning();
    await writeAudit(tx, {
      staffId,
      action: 'challenge.create',
      entityType: 'challenge',
      entityId: String(row!.id),
      summary: `新增館主挑戰：${roleName(row!)}${row!.active ? '' : '（停用）'}`,
      payload: challengeAudit(row!),
    });
    return row!;
  });
}

export async function updateChallenge(staffId: number, id: number, input: Partial<ChallengeRowInput> & { imagePath?: string | null }) {
  return db.transaction(async (tx) => {
    const before = await challengeRow(tx, id, true);
    checkWindow(input.startsAt !== undefined ? input.startsAt : before.startsAt, input.endsAt !== undefined ? input.endsAt : before.endsAt);
    const [row] = await tx
      .update(challenges)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(challenges.id, id))
      .returning();
    const toggled = input.active !== undefined && input.active !== before.active;
    await writeAudit(tx, {
      staffId,
      action: 'challenge.update',
      entityType: 'challenge',
      entityId: String(id),
      summary: toggled ? `${row!.active ? '啟用' : '停用'}館主挑戰：${roleName(row!)}` : input.imagePath !== undefined ? `更換館主挑戰圖片：${roleName(row!)}` : `修改館主挑戰：${roleName(row!)}`,
      payload: { before: challengeAudit(before), after: challengeAudit(row!) },
    });
    return { before, after: row! };
  });
}

/** 調整挑戰的顯示順序：要送全部（未刪除的）挑戰，避免兩個人同時調整時順序亂掉 */
export async function reorderChallenges(staffId: number, ids: number[]) {
  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: challenges.id, role: challenges.role, name: challenges.name })
      .from(challenges)
      .where(isNull(challenges.deletedAt))
      .for('update');
    const known = new Set(rows.map((r) => r.id));
    if (new Set(ids).size !== ids.length || ids.length !== known.size || ids.some((id) => !known.has(id))) {
      throw badRequest('挑戰清單已經有變動，請重新整理後再調整順序');
    }
    for (const [i, id] of ids.entries()) {
      await tx
        .update(challenges)
        .set({ sortOrder: i + 1 })
        .where(eq(challenges.id, id));
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    await writeAudit(tx, {
      staffId,
      action: 'challenge.reorder',
      entityType: 'challenge',
      entityId: 'order',
      summary: `調整館主挑戰順序：${ids.map((id) => roleName(byId.get(id)!)).join('、')}`,
      payload: { ids },
    });
  });
}

/** 刪除只做標記：已發的獎勵紀錄還指向這個挑戰 */
export async function deleteChallenge(staffId: number, id: number) {
  await db.transaction(async (tx) => {
    const before = await challengeRow(tx, id, true);
    const now = new Date();
    await tx.update(challenges).set({ active: false, deletedAt: now, updatedAt: now }).where(eq(challenges.id, id));
    await writeAudit(tx, {
      staffId,
      action: 'challenge.delete',
      entityType: 'challenge',
      entityId: String(id),
      summary: `刪除館主挑戰：${roleName(before)}，已發的獎勵不收回`,
      payload: challengeAudit(before),
    });
  });
}

/** 成就稱號名稱：去掉前後空白，空字串視為不發 */
function cleanTitleName(name: string | null | undefined): string | null {
  const t = name?.trim() ?? '';
  if (!t) return null;
  if ([...t].length > CHALLENGE_TITLE_MAX) throw badRequest(`成就稱號最多 ${CHALLENGE_TITLE_MAX} 個字`);
  return t;
}

/** 檢查獎勵設定，回傳要寫進資料表的欄位 */
async function rewardColumns(ex: Executor, input: ChallengeMilestoneInput) {
  if (!Number.isInteger(input.wins) || input.wins < 1) throw badRequest('勝場門檻至少 1');
  if (!Number.isInteger(input.points) || input.points < 0) throw badRequest('點數必須是 0 以上的整數');
  const titleName = cleanTitleName(input.titleName);
  if (input.points === 0 && !input.decoration && input.productId === null && !titleName) throw badRequest('請至少設定一項獎勵：點數、裝飾、實體兌換券或成就稱號');
  let decorationName: string | null = null;
  if (input.decoration) {
    const d = await loadDecoration(ex, input.decoration.kind, input.decoration.id);
    if (!d) throw badRequest('請選擇已啟用的裝飾');
    decorationName = d.name;
  }
  if (input.productId !== null) {
    const [p] = await ex.select().from(products).where(eq(products.id, input.productId));
    if (!p) throw badRequest('找不到這個商品');
    if (p.avatarFrameId || p.customTitleId || p.rankingBarId) throw badRequest('裝飾類商品不能當作實體兌換券，請改用「裝飾」欄位');
  }
  return {
    wins: input.wins,
    points: input.points,
    decorationKind: input.decoration?.kind ?? null,
    decorationId: input.decoration?.id ?? null,
    decorationName,
    productId: input.productId,
    titleName,
  };
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === '23505' || e?.cause?.code === '23505';
}

const duplicateWins = (wins: number) => conflict(`已經有 ${wins} 勝的里程碑；同一個門檻只能有一個啟用中的里程碑`);

async function milestoneLabel(ex: Executor, m: MilestoneRow): Promise<string> {
  const [view] = await milestoneViews(ex, [m]);
  return describeChallengeReward(view!, DECORATION_KIND_LABELS);
}

export async function createMilestone(staffId: number, challengeId: number, input: ChallengeMilestoneInput) {
  return db
    .transaction(async (tx) => {
      const c = await challengeRow(tx, challengeId, true);
      const values = await rewardColumns(tx, input);
      const [row] = await tx
        .insert(challengeMilestones)
        .values({ challengeId, ...values })
        .returning();
      await writeAudit(tx, {
        staffId,
        action: 'challenge.milestone.create',
        entityType: 'challenge',
        entityId: String(challengeId),
        summary: `${roleName(c)}新增里程碑：${row!.wins} 勝得 ${await milestoneLabel(tx, row!)}`,
        payload: { milestoneId: row!.id, ...values },
      });
      return row!;
    })
    .catch((err) => {
      if (isUniqueViolation(err)) throw duplicateWins(input.wins);
      throw err;
    });
}

async function lockMilestone(tx: Tx, challengeId: number, milestoneId: number) {
  const c = await challengeRow(tx, challengeId, true);
  const [m] = await tx
    .select()
    .from(challengeMilestones)
    .where(and(eq(challengeMilestones.id, milestoneId), eq(challengeMilestones.challengeId, challengeId)))
    .for('update');
  if (!m) throw notFound('找不到這個里程碑');
  const [held] = await tx.select({ n: sql<number>`count(*)::int` }).from(challengeRewards).where(eq(challengeRewards.milestoneId, m.id));
  return { c, m, holders: held?.n ?? 0 };
}

/** 補發成就稱號給已經領過這個里程碑的人，解鎖時間用當初領獎的時間；回傳這次新取得的人 */
async function backfillMilestoneTitle(tx: Tx, milestoneId: number): Promise<number[]> {
  const holders = await tx.select({ userId: challengeRewards.userId, at: challengeRewards.createdAt }).from(challengeRewards).where(eq(challengeRewards.milestoneId, milestoneId));
  if (holders.length === 0) return [];
  const inserted = await tx
    .insert(userTitles)
    .values(holders.map((h) => ({ userId: h.userId, titleId: challengeTitleId(milestoneId), unlockedAt: h.at })))
    .onConflictDoNothing()
    .returning({ userId: userTitles.userId });
  return inserted.map((r) => r.userId);
}

/** 只改成就稱號：其他獎勵照留，不重新檢查裝飾是否仍啟用 */
function titleOnly(m: MilestoneRow, titleName: string | null) {
  if (!titleName && m.points === 0 && !m.decorationId && m.productId === null) throw badRequest('請至少設定一項獎勵：點數、裝飾、實體兌換券或成就稱號');
  return { titleName };
}

/** 已經有人領過的里程碑只能停用、重新啟用，或加上、改名成就稱號；不能改門檻和其他獎勵，也不能拿掉稱號 */
export async function updateMilestone(staffId: number, challengeId: number, milestoneId: number, input: Partial<ChallengeMilestoneInput> & { disabled?: boolean }) {
  const { disabled, titleName: titleInput, ...reward } = input;
  const { notices, ...rest } = await db
    .transaction(async (tx) => {
      const { c, m, holders } = await lockMilestone(tx, challengeId, milestoneId);
      const changesReward = Object.keys(reward).length > 0;
      if (changesReward && holders > 0) throw badRequest(`已經有 ${holders} 人領過這個里程碑，不能修改門檻和獎勵，只能停用或設定成就稱號`);
      const titleName = titleInput !== undefined ? cleanTitleName(titleInput) : m.titleName;
      if (holders > 0 && m.titleName && !titleName) throw badRequest(`已經有 ${holders} 人取得這個成就稱號，不能拿掉，只能改名`);
      const values = changesReward
        ? await rewardColumns(tx, {
            wins: reward.wins ?? m.wins,
            points: reward.points ?? m.points,
            titleName,
            decoration: reward.decoration !== undefined ? reward.decoration : m.decorationKind && m.decorationId ? { kind: m.decorationKind, id: m.decorationId } : null,
            productId: reward.productId !== undefined ? reward.productId : m.productId,
          })
        : titleInput !== undefined
          ? titleOnly(m, titleName)
          : {};
      const [row] = await tx
        .update(challengeMilestones)
        .set({ ...values, ...(disabled !== undefined ? { disabled } : {}), updatedAt: new Date() })
        .where(eq(challengeMilestones.id, m.id))
        .returning();
      const titleAdded = !m.titleName && row!.titleName !== null;
      const backfilled = titleAdded ? await backfillMilestoneTitle(tx, m.id) : [];
      const notices: NotificationInput[] = backfilled.map((userId) => ({
        userId,
        title: '館主挑戰獎勵',
        body: `你在${roleName(c)}累計 ${row!.wins} 勝，補發成就稱號「${row!.titleName}」。到稱號頁配戴，排名上你的名字旁就會出現。`,
        eventId: null,
        url: '/titles?category=challenge',
      }));
      await createNotifications(tx, notices);
      const toggled = disabled !== undefined && disabled !== m.disabled;
      await writeAudit(tx, {
        staffId,
        action: 'challenge.milestone.update',
        entityType: 'challenge',
        entityId: String(challengeId),
        summary: toggled
          ? `${roleName(c)}${row!.disabled ? '停用' : '重新啟用'} ${row!.wins} 勝的里程碑`
          : `${roleName(c)}修改里程碑：${row!.wins} 勝得 ${await milestoneLabel(tx, row!)}${backfilled.length ? `，補發成就稱號給 ${backfilled.length} 人` : ''}`,
        payload: { milestoneId: m.id, before: m, after: row!, titleBackfilled: backfilled },
      });
      return { row: row!, notices };
    })
    .catch((err) => {
      if (isUniqueViolation(err)) throw duplicateWins(input.wins ?? 0);
      throw err;
    });
  await sendPush(notices);
  return rest.row;
}

export async function deleteMilestone(staffId: number, challengeId: number, milestoneId: number) {
  await db.transaction(async (tx) => {
    const { c, m, holders } = await lockMilestone(tx, challengeId, milestoneId);
    if (holders > 0) throw badRequest(`已經有 ${holders} 人領過這個里程碑，不能刪除，只能停用`);
    await tx.delete(challengeMilestones).where(eq(challengeMilestones.id, m.id));
    await writeAudit(tx, {
      staffId,
      action: 'challenge.milestone.delete',
      entityType: 'challenge',
      entityId: String(challengeId),
      summary: `${roleName(c)}刪除 ${m.wins} 勝的里程碑`,
      payload: { milestoneId: m.id, before: m },
    });
  });
}

/* ---------- 工作台：登記勝負 ---------- */

const recordedBy = staffAccounts;

async function staffAttempts(where: ReturnType<typeof and>, limit: number): Promise<StaffChallengeAttempt[]> {
  const rows = await db
    .select({
      a: challengeAttempts,
      challengeName: challenges.name,
      challengeRole: challenges.role,
      memberNo: users.memberNo,
      userName: users.displayName,
      staffName: recordedBy.displayName,
    })
    .from(challengeAttempts)
    .innerJoin(challenges, eq(challengeAttempts.challengeId, challenges.id))
    .innerJoin(users, eq(challengeAttempts.userId, users.id))
    .innerJoin(recordedBy, eq(challengeAttempts.createdByStaffId, recordedBy.id))
    .where(and(where, live))
    .orderBy(desc(challengeAttempts.createdAt), desc(challengeAttempts.id))
    .limit(limit);
  const rewards = await rewardLinesByAttempt(db, rows.map((r) => r.a.id));
  return rows.map((r) => ({
    id: r.a.id,
    challengeId: r.a.challengeId,
    challengeName: `${CHALLENGE_ROLE_LABELS[r.challengeRole]}・${r.challengeName}`,
    userId: r.a.userId,
    memberNo: r.memberNo,
    userName: r.userName,
    won: r.a.won,
    note: r.a.note,
    staffId: r.a.createdByStaffId,
    staffName: r.staffName,
    createdAt: r.a.createdAt.toISOString(),
    rewards: rewards.get(r.a.id) ?? [],
  }));
}

/** 這個挑戰最近登記的紀錄，工作台右側「剛剛登記」用 */
export async function recentAttempts(challengeId: number): Promise<StaffChallengeAttempt[]> {
  await challengeRow(db, challengeId);
  return staffAttempts(eq(challengeAttempts.challengeId, challengeId), 10);
}

function rewardLinesFor(milestones: StaffChallengeMilestone[]): ChallengeRewardLine[] {
  return milestones.map((m) => ({ milestoneId: m.id, wins: m.wins, label: describeChallengeReward(m, DECORATION_KIND_LABELS) }));
}

export async function staffChallengePlayer(challengeId: number, userId: number): Promise<StaffChallengePlayer> {
  const c = await challengeRow(db, challengeId);
  const [user] = await db
    .select({ id: users.id, memberNo: users.memberNo, displayName: users.displayName, teamName: teams.name })
    .from(users)
    .leftJoin(teams, eq(users.teamId, teams.id))
    .where(eq(users.id, userId));
  if (!user) throw notFound('找不到這位選手');
  const [progress, miles, attempts] = await Promise.all([
    progressOf(db, c.id, userId),
    milestonesOf(db, [c.id]),
    staffAttempts(and(eq(challengeAttempts.challengeId, c.id), eq(challengeAttempts.userId, userId)), 50),
  ]);
  const next = reachedMilestones(progress.wins + 1, miles.get(c.id) ?? [], progress.claimedMilestoneIds);
  return { user, progress, nextWinRewards: rewardLinesFor(next), attempts };
}

interface Granted {
  milestone: StaffChallengeMilestone;
  label: string;
  points: number;
  decoration: boolean;
  voucher: boolean;
  title: boolean;
}

/** 發一個里程碑的獎勵；這個人已經領過時回傳 null */
async function grantMilestone(tx: Tx, staffId: number, c: ChallengeRow, userId: number, attemptId: number, m: StaffChallengeMilestone): Promise<Granted | null> {
  const label = describeChallengeReward(m, DECORATION_KIND_LABELS);
  const [reward] = await tx
    .insert(challengeRewards)
    .values({ userId, challengeId: c.id, milestoneId: m.id, attemptId, label })
    .onConflictDoNothing()
    .returning();
  if (!reward) return null;
  let points = 0;
  if (m.points > 0) {
    const done = await applyPoints(tx, {
      userId,
      delta: m.points,
      source: 'challenge',
      refKey: `challenge:${m.id}:user:${userId}`,
      reason: `${roleName(c)} ${m.wins} 勝獎勵`,
    });
    if (done) points = m.points;
  }
  let decoration = false;
  if (m.decoration) {
    const d = await loadDecoration(tx, m.decoration.kind, m.decoration.id);
    // 裝飾在設定後被停用時就不發，其他獎勵照發
    if (d) decoration = (await giveDecoration(tx, d, [userId])).length > 0;
  }
  let redemptionId: number | null = null;
  if (m.product) {
    const [p] = await tx.select().from(products).where(eq(products.id, m.product.id)).for('update');
    if (p) {
      // 獎勵已經打到了，庫存不足也照發，只是不再往下扣
      if (p.stock !== null && p.stock > 0) await tx.update(products).set({ stock: p.stock - 1 }).where(eq(products.id, p.id));
      const [r] = await tx
        .insert(redemptions)
        .values({ userId, productId: p.id, productName: p.name, cost: 0, status: 'pending', issuedByStaffId: staffId, issueNote: `${roleName(c)} ${m.wins} 勝獎勵` })
        .returning();
      redemptionId = r!.id;
    }
  }
  let title = false;
  if (m.titleName) {
    const inserted = await tx.insert(userTitles).values({ userId, titleId: challengeTitleId(m.id), unlockedAt: new Date() }).onConflictDoNothing().returning();
    title = inserted.length > 0;
  }
  await tx.update(challengeRewards).set({ points, decorationGranted: decoration, redemptionId }).where(eq(challengeRewards.id, reward.id));
  return { milestone: m, label, points, decoration, voucher: redemptionId !== null, title };
}

function rewardNotice(c: ChallengeRow, userId: number, g: Granted): NotificationInput {
  const where = [
    ...(g.title ? ['成就稱號可以到「稱號」頁配戴'] : []),
    ...(g.points > 0 ? ['點數可以到點數商城兌換商品'] : []),
    ...(g.decoration ? ['裝飾可以到「稱號」頁套用'] : []),
    ...(g.voucher ? ['實體獎勵到「我的兌換券」出示領取碼領取'] : []),
  ].join('，');
  return {
    userId,
    title: '館主挑戰獎勵',
    body: `打倒${roleName(c)}累計 ${g.milestone.wins} 勝，獲得${g.label}。${where ? `${where}。` : ''}`,
    eventId: null,
    url: `/challenges/${c.id}/me`,
  };
}

export async function recordAttempt(staffId: number, input: { challengeId: number; userId: number; won: boolean; note: string }): Promise<ChallengeRecordResult> {
  const note = input.note.trim();
  const { attemptId, notices } = await db.transaction(async (tx) => {
    const c = await challengeRow(tx, input.challengeId);
    if (!challengeOpen(c)) throw badRequest('這個挑戰目前沒有開放，請先到「挑戰設定」確認啟用與期間');
    // 鎖住選手，同一位選手同時送出的兩筆勝場會排隊處理，不會重複發獎
    const [user] = await tx.select({ id: users.id, name: users.displayName }).from(users).where(eq(users.id, input.userId)).for('update');
    if (!user) throw notFound('找不到這位選手');
    // 綁定同一個 Google 帳號的會員就是登記人自己：不能幫自己登記，避免自己刷勝場
    const [self] = await tx
      .select({ userId: oauthAccounts.userId })
      .from(staffAccounts)
      .innerJoin(oauthAccounts, and(eq(oauthAccounts.provider, 'google'), eq(oauthAccounts.subject, staffAccounts.googleSub)))
      .where(and(eq(staffAccounts.id, staffId), eq(oauthAccounts.userId, user.id)));
    if (self) throw forbidden('不能登記自己的挑戰紀錄，請其他工作人員登記');
    const [attempt] = await tx
      .insert(challengeAttempts)
      .values({ challengeId: c.id, userId: user.id, won: input.won, note, createdByStaffId: staffId })
      .returning();
    const granted: Granted[] = [];
    let wins = 0;
    if (input.won) {
      const [tally] = await tx
        .select({ wins: sql<number>`count(*)::int` })
        .from(challengeAttempts)
        .where(and(eq(challengeAttempts.challengeId, c.id), eq(challengeAttempts.userId, user.id), eq(challengeAttempts.won, true), live));
      wins = tally?.wins ?? 0;
      const miles = (await milestonesOf(tx, [c.id])).get(c.id) ?? [];
      for (const m of reachedMilestones(wins, miles, await claimedOf(tx, c.id, user.id))) {
        const g = await grantMilestone(tx, staffId, c, user.id, attempt!.id, m);
        if (g) granted.push(g);
      }
    }
    const result = input.won ? `勝（第 ${wins} 勝）` : '敗';
    const gifts = granted.map((g) => `${g.milestone.wins} 勝獎勵：${g.label}`).join('；');
    await writeAudit(tx, {
      staffId,
      action: 'challenge.attempt.record',
      entityType: 'challenge',
      entityId: String(c.id),
      summary: `${user.name} 挑戰${roleName(c)}：${result}${gifts ? `，發出 ${gifts}` : ''}${note ? `。備註：${note}` : ''}`,
      payload: {
        attemptId: attempt!.id,
        userId: user.id,
        won: input.won,
        note,
        rewards: granted.map((g) => ({ milestoneId: g.milestone.id, wins: g.milestone.wins, points: g.points, decoration: g.decoration, voucher: g.voucher, title: g.title })),
      },
    });
    const notices = granted.map((g) => rewardNotice(c, user.id, g));
    await createNotifications(tx, notices);
    return { attemptId: attempt!.id, notices };
  });
  await sendPush(notices);
  const [attempt] = await staffAttempts(eq(challengeAttempts.id, attemptId), 1);
  return { attempt: attempt!, progress: await progressOf(db, input.challengeId, input.userId) };
}

/** 刪除記錯的紀錄：只做標記；已發的獎勵不收回，之後再達到同一門檻也不會重發 */
export async function deleteAttempt(staff: StaffUser, attemptId: number): Promise<ChallengeProgress> {
  const staffId = staff.id;
  const { challengeId, userId } = await db.transaction(async (tx) => {
    const [a] = await tx.select().from(challengeAttempts).where(eq(challengeAttempts.id, attemptId)).for('update');
    if (!a || a.deletedAt) throw notFound('找不到這筆挑戰紀錄');
    const c = await challengeRow(tx, a.challengeId);
    if (!recordsAll(staff)) {
      await assertCanRecord(staff, c.id);
      if (a.createdByStaffId !== staff.id) throw forbidden('館主只能刪除自己登記的紀錄，請洽工作人員');
      if (Date.now() - a.createdAt.getTime() > KEEPER_UNDO_MINUTES * 60 * 1000)
        throw forbidden(`館主只能刪除 ${KEEPER_UNDO_MINUTES} 分鐘內登記的紀錄，更早的請洽工作人員`);
    }
    const [user] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, a.userId));
    await tx.update(challengeAttempts).set({ deletedAt: new Date(), deletedByStaffId: staffId }).where(eq(challengeAttempts.id, a.id));
    const kept = await tx.select({ label: challengeRewards.label, wins: challengeMilestones.wins }).from(challengeRewards).innerJoin(challengeMilestones, eq(challengeRewards.milestoneId, challengeMilestones.id)).where(eq(challengeRewards.attemptId, a.id));
    await writeAudit(tx, {
      staffId,
      action: 'challenge.attempt.delete',
      entityType: 'challenge',
      entityId: String(c.id),
      summary: `刪除 ${user?.name ?? ''} 挑戰${roleName(c)}的${a.won ? '勝場' : '敗場'}紀錄（${a.createdAt.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}）${
        kept.length ? `；這筆發出的 ${kept.map((k) => `${k.wins} 勝獎勵`).join('、')}不收回，之後再達到也不會重發` : ''
      }`,
      payload: { attemptId: a.id, userId: a.userId, won: a.won, note: a.note, createdAt: a.createdAt.toISOString(), keptRewards: kept },
    });
    return { challengeId: c.id, userId: a.userId };
  });
  return progressOf(db, challengeId, userId);
}

