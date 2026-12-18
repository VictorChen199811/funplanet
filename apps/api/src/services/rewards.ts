import { cappedGrant, missionClaimKey, missionOpen, normalizeMissionConfig, taipeiWeekStart } from '@funplanet/domain';
import { MISSION_REPEAT_PERIODS, splitSpend } from '@funplanet/shared';
import type {
  IssueVoucherInput,
  LedgerProblem,
  LedgerVerifyResult,
  MissionClaimResult,
  MissionCodeStats,
  MissionConfigs,
  MissionKind,
  MissionView,
  PointLedgerEntry,
  PointSource,
  PointWallet,
  ProductCategory,
  ProductCategoryInput,
  Redemption,
  RedemptionStatus,
  ShopOverview,
  ShopProduct,
  BundleItem,
  BundleItemInput,
  StaffLedgerEntry,
  StaffMission,
  StaffProduct,
  StaffProductCategory,
  StaffRedemption,
} from '@funplanet/shared';
import { and, asc, count, desc, eq, gte, getTableColumns, ilike, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { parseMissionCode, randomToken, sign, verifyMissionCode, verifyRedemptionCode } from '../auth/crypto.js';
import { db, type Executor, type Tx } from '../db/client.js';
import { type RedemptionBundleSnapshot, avatarFrames, customTitles, rankingBars, userAvatarFrames, userCustomTitles, userRankingBars, events, missionCodes, missions, pointLedger, productCategories, products, redemptions, staffAccounts, users } from '../db/schema.js';
import { badRequest, conflict, notFound } from '../http.js';
import { writeAudit } from './audit.js';
import { featureEnabled, featureEnabledFor } from './features.js';
import { logoUrl } from './config.js';
import { takeOffRankingBar, wearRedeemedRankingBar } from './rankingBars.js';
import { createNotifications, sendPush, type NotificationInput } from './notify.js';

type MissionRow = typeof missions.$inferSelect;
type ProductRow = typeof products.$inferSelect;
type CategoryRow = typeof productCategories.$inferSelect;
type RedemptionRow = typeof redemptions.$inferSelect;
type LedgerRow = typeof pointLedger.$inferSelect;

/* ---------- 帳本 ---------- */

const GENESIS = 'genesis';

type HashedFields = Pick<
  LedgerRow,
  'userId' | 'delta' | 'balanceAfter' | 'wallet' | 'source' | 'missionId' | 'eventId' | 'redemptionId' | 'staffId' | 'reason' | 'refKey' | 'createdAt'
>;

function ledgerHash(prevHash: string, r: HashedFields): string {
  return sign(
    JSON.stringify([
      prevHash,
      r.userId,
      r.delta,
      r.balanceAfter,
      r.source,
      r.missionId,
      r.eventId,
      r.redemptionId,
      r.staffId,
      r.reason,
      r.refKey,
      r.createdAt.toISOString(),
      // 獎勵點數上線前的紀錄都是商城點數；只在獎勵點數加上錢包，舊紀錄的雜湊維持不變
      ...(r.wallet === 'shop' ? [] : [r.wallet]),
    ]),
  );
}

export interface PointChange {
  userId: number;
  delta: number;
  source: PointSource;
  /** 同一件事的唯一鍵；重複入帳時回傳 null */
  refKey: string;
  reason: string;
  /** 預設是商城點數 */
  wallet?: PointWallet;
  missionId?: number | null;
  eventId?: number | null;
  redemptionId?: number | null;
  staffId?: number | null;
}

export const WALLET_NAMES: Record<PointWallet, string> = { shop: '點數', bonus: '獎勵點數' };

async function lockUser(tx: Tx, userId: number) {
  const [user] = await tx
    .select({ id: users.id, pointBalance: users.pointBalance, bonusBalance: users.bonusBalance, memberNo: users.memberNo, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, userId))
    .for('update');
  if (!user) throw notFound('找不到這位選手');
  return user;
}

/** 所有點數異動的唯一入口：鎖住選手、寫入帳本並串上雜湊鏈、更新餘額 */
export async function applyPoints(tx: Tx, change: PointChange): Promise<{ entry: LedgerRow; balance: number } | null> {
  if (!Number.isInteger(change.delta) || change.delta === 0) throw badRequest('點數異動必須是非 0 的整數');
  const user = await lockUser(tx, change.userId);
  const wallet = change.wallet ?? 'shop';
  const current = wallet === 'bonus' ? user.bonusBalance : user.pointBalance;
  const balance = current + change.delta;
  if (balance < 0) throw badRequest(`${WALLET_NAMES[wallet]}不足，目前只有 ${current} 點`);
  const [last] = await tx
    .select({ hash: pointLedger.hash })
    .from(pointLedger)
    .where(eq(pointLedger.userId, change.userId))
    .orderBy(desc(pointLedger.id))
    .limit(1);
  const prevHash = last?.hash ?? GENESIS;
  const fields: HashedFields = {
    userId: change.userId,
    delta: change.delta,
    balanceAfter: balance,
    wallet,
    source: change.source,
    missionId: change.missionId ?? null,
    eventId: change.eventId ?? null,
    redemptionId: change.redemptionId ?? null,
    staffId: change.staffId ?? null,
    reason: change.reason,
    refKey: change.refKey,
    createdAt: new Date(),
  };
  const [entry] = await tx
    .insert(pointLedger)
    .values({ ...fields, prevHash, hash: ledgerHash(prevHash, fields) })
    .onConflictDoNothing({ target: pointLedger.refKey })
    .returning();
  if (!entry) return null;
  await tx
    .update(users)
    .set(wallet === 'bonus' ? { bonusBalance: balance } : { pointBalance: balance })
    .where(eq(users.id, change.userId));
  return { entry, balance };
}

/** 重算每位選手的雜湊鏈與餘額；任何繞過 applyPoints 的修改都會在這裡露出來 */
export async function verifyLedger(): Promise<LedgerVerifyResult> {
  const [rows, people] = await Promise.all([
    db.select().from(pointLedger).orderBy(asc(pointLedger.userId), asc(pointLedger.id)),
    db.select({ id: users.id, memberNo: users.memberNo, displayName: users.displayName, pointBalance: users.pointBalance, bonusBalance: users.bonusBalance }).from(users),
  ]);
  const byId = new Map(people.map((p) => [p.id, p] as const));
  const problems: LedgerProblem[] = [];
  const report = (userId: number, ledgerId: number | null, issue: string) => {
    const p = byId.get(userId);
    problems.push({ userId, memberNo: p?.memberNo ?? '', userName: p?.displayName ?? '', ledgerId, issue });
  };
  // 兩個錢包共用同一條雜湊鏈，餘額各自累計
  const state = new Map<number, { hash: string; shop: number; bonus: number }>();
  for (const r of rows) {
    const prev = state.get(r.userId) ?? { hash: GENESIS, shop: 0, bonus: 0 };
    if (r.prevHash !== prev.hash) report(r.userId, r.id, '與上一筆的雜湊鏈接不上，可能有紀錄被刪除或插入');
    if (r.hash !== ledgerHash(r.prevHash, r)) report(r.userId, r.id, '內容與雜湊不符，紀錄可能被修改');
    const balance = prev[r.wallet] + r.delta;
    if (r.balanceAfter !== balance) report(r.userId, r.id, `${WALLET_NAMES[r.wallet]}異動後餘額應為 ${balance}，紀錄上是 ${r.balanceAfter}`);
    state.set(r.userId, { ...prev, hash: r.hash, [r.wallet]: balance });
  }
  for (const p of people) {
    const expected = state.get(p.id) ?? { shop: 0, bonus: 0 };
    if (p.pointBalance !== expected.shop) report(p.id, null, `目前餘額 ${p.pointBalance} 與帳本加總 ${expected.shop} 不符`);
    if (p.bonusBalance !== expected.bonus) report(p.id, null, `目前獎勵點數 ${p.bonusBalance} 與帳本加總 ${expected.bonus} 不符`);
  }
  return { ok: problems.length === 0, users: state.size, entries: rows.length, problems };
}

/* ---------- 任務 ---------- */

function toMissionView(m: MissionRow): MissionView {
  return {
    id: m.id,
    kind: m.kind,
    title: m.title,
    description: m.description,
    imageUrl: logoUrl(m.imagePath),
    points: m.points,
    config: normalizeMissionConfig(m.kind, m.config),
    startsAt: m.startsAt?.toISOString() ?? null,
    endsAt: m.endsAt?.toISOString() ?? null,
  };
}

export async function listStaffMissions(): Promise<StaffMission[]> {
  const rows = await db.select().from(missions).where(isNull(missions.deletedAt)).orderBy(desc(missions.active), desc(missions.id));
  const stats = await db
    .select({ missionId: pointLedger.missionId, claims: count(), points: sql<number>`coalesce(sum(${pointLedger.delta}), 0)::int` })
    .from(pointLedger)
    .where(eq(pointLedger.source, 'mission'))
    .groupBy(pointLedger.missionId);
  const byMission = new Map(stats.map((s) => [s.missionId, s] as const));
  return rows.map((m) => ({
    ...toMissionView(m),
    active: m.active,
    listed: m.listed,
    claims: byMission.get(m.id)?.claims ?? 0,
    pointsGranted: byMission.get(m.id)?.points ?? 0,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  }));
}

export async function getMission(id: number): Promise<MissionRow> {
  const [m] = await db.select().from(missions).where(and(eq(missions.id, id), isNull(missions.deletedAt)));
  if (!m) throw notFound('找不到這個任務');
  return m;
}

export interface MissionInput {
  kind: MissionKind;
  title: string;
  description: string;
  points: number;
  config: unknown;
  startsAt: Date | null;
  endsAt: Date | null;
  active: boolean;
  listed: boolean;
}

function checkWindow(startsAt: Date | null, endsAt: Date | null) {
  if (startsAt && endsAt && endsAt <= startsAt) throw badRequest('結束時間必須晚於開始時間');
}

export async function createMission(staffId: number, input: MissionInput) {
  checkWindow(input.startsAt, input.endsAt);
  const { row, notices } = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(missions)
      .values({ ...input, config: normalizeMissionConfig(input.kind, input.config), qrSecret: randomToken(24), createdByStaffId: staffId })
      .returning();
    const grants = await backfillSignupMission(tx, row!);
    await writeAudit(tx, {
      staffId,
      action: 'mission.create',
      entityType: 'mission',
      entityId: String(row!.id),
      summary: `新增任務「${row!.title}」${row!.points} 點${backfillNote(grants)}`,
      payload: { ...toMissionView(row!), active: row!.active, listed: row!.listed, ...backfillPayload(grants) },
    });
    const notices = signupNotices(grants);
    await createNotifications(tx, notices);
    return { row: row!, notices };
  });
  await sendPush(notices);
  return row;
}

/**
 * 任務類型建立後原則上不能改，避免已發出的點數對不上原本的規則；
 * 唯一的例外是「掃描 QR code」改成「註冊會員」：掃碼領過的人不會重複拿，其他已填完資料的會員會補發。
 */
export async function updateMission(staffId: number, id: number, input: Partial<MissionInput> & { imagePath?: string | null }) {
  const { result, notices } = await db.transaction(async (tx) => {
    const [before] = await tx.select().from(missions).where(eq(missions.id, id)).for('update');
    if (!before || before.deletedAt) throw notFound('找不到這個任務');
    const startsAt = input.startsAt !== undefined ? input.startsAt : before.startsAt;
    const endsAt = input.endsAt !== undefined ? input.endsAt : before.endsAt;
    checkWindow(startsAt, endsAt);
    const { config, kind: nextKind, ...rest } = input;
    const kind = nextKind ?? before.kind;
    if (kind !== before.kind && !(before.kind === 'qr_scan' && kind === 'signup')) throw badRequest('任務類型建立後不能修改；只有掃描 QR code 任務可以改成註冊會員任務');
    const [row] = await tx
      .update(missions)
      .set({
        ...rest,
        kind,
        ...(config !== undefined || kind !== before.kind ? { config: normalizeMissionConfig(kind, config ?? before.config) } : {}),
        updatedAt: new Date(),
      })
      .where(eq(missions.id, id))
      .returning();
    const grants = await backfillSignupMission(tx, row!);
    const converted = kind !== before.kind ? '，改為註冊會員自動發放' : '';
    await writeAudit(tx, {
      staffId,
      action: 'mission.update',
      entityType: 'mission',
      entityId: String(id),
      summary: `修改任務「${row!.title}」${converted}${backfillNote(grants)}`,
      payload: {
        before: { ...toMissionView(before), active: before.active, listed: before.listed },
        after: { ...toMissionView(row!), active: row!.active, listed: row!.listed },
        ...backfillPayload(grants),
      },
    });
    const notices = signupNotices(grants);
    await createNotifications(tx, notices);
    return { result: { before, after: row! }, notices };
  });
  await sendPush(notices);
  return result;
}

/**
 * 刪除任務：已發出的點數紀錄還指向這個任務，所以只標記刪除並停用。
 * 停用後 QR code（含一次性 QR）掃了都拿不到點，賽事結算也不會再發。
 */
export async function deleteMission(staffId: number, id: number) {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(missions).where(eq(missions.id, id)).for('update');
    if (!before || before.deletedAt) throw notFound('找不到這個任務');
    const now = new Date();
    await tx.update(missions).set({ active: false, deletedAt: now, updatedAt: now }).where(eq(missions.id, id));
    await writeAudit(tx, {
      staffId,
      action: 'mission.delete',
      entityType: 'mission',
      entityId: String(id),
      summary: `刪除任務「${before.title}」`,
      payload: { ...toMissionView(before), active: before.active, listed: before.listed },
    });
  });
}

export async function rotateMissionQr(staffId: number, id: number) {
  return db.transaction(async (tx) => {
    const [row] = await tx.update(missions).set({ qrSecret: randomToken(24), updatedAt: new Date() }).where(eq(missions.id, id)).returning();
    if (!row) throw notFound('找不到這個任務');
    if (row.kind !== 'qr_scan') throw badRequest('只有 QR 任務有 QR code');
    await writeAudit(tx, {
      staffId,
      action: 'mission.rotate_qr',
      entityType: 'mission',
      entityId: String(id),
      summary: `重新產生任務「${row.title}」的 QR code，舊的 QR code 已失效`,
    });
    return row;
  });
}

/* ---------- 一次性 QR ---------- */

export const MAX_CODES_PER_BATCH = 200;

async function singleUseMission(ex: Executor, id: number, lock = false) {
  const q = ex.select().from(missions).where(eq(missions.id, id));
  const [m] = lock ? await q.for('update') : await q;
  if (!m) throw notFound('找不到這個任務');
  if (m.kind !== 'qr_single_use') throw badRequest('只有一次性 QR 任務可以產生多張 QR code');
  return m;
}

export async function missionCodeStats(id: number): Promise<MissionCodeStats> {
  await singleUseMission(db, id);
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      claimed: sql<number>`count(${missionCodes.claimedAt})::int`,
      voided: sql<number>`count(${missionCodes.voidedAt})::int`,
    })
    .from(missionCodes)
    .where(eq(missionCodes.missionId, id));
  const total = row?.total ?? 0;
  const claimed = row?.claimed ?? 0;
  const voided = row?.voided ?? 0;
  return { total, claimed, voided, unused: total - claimed - voided };
}

export async function createMissionCodes(staffId: number, id: number, howMany: number): Promise<number[]> {
  if (!Number.isInteger(howMany) || howMany < 1 || howMany > MAX_CODES_PER_BATCH) throw badRequest(`一次可以產生 1 到 ${MAX_CODES_PER_BATCH} 張`);
  return db.transaction(async (tx) => {
    const m = await singleUseMission(tx, id, true);
    const rows = await tx
      .insert(missionCodes)
      .values(Array.from({ length: howMany }, () => ({ missionId: id, createdByStaffId: staffId })))
      .returning({ id: missionCodes.id });
    await writeAudit(tx, {
      staffId,
      action: 'mission.create_codes',
      entityType: 'mission',
      entityId: String(id),
      summary: `為任務「${m.title}」產生 ${howMany} 張一次性 QR code`,
      payload: { codeIds: rows.map((r) => r.id) },
    });
    return rows.map((r) => r.id);
  });
}

/** 未使用的 QR，依產生順序，給重新列印用 */
export async function unusedMissionCodeIds(id: number): Promise<number[]> {
  await singleUseMission(db, id);
  const rows = await db
    .select({ id: missionCodes.id })
    .from(missionCodes)
    .where(and(eq(missionCodes.missionId, id), isNull(missionCodes.claimedAt), isNull(missionCodes.voidedAt)))
    .orderBy(asc(missionCodes.id))
    .limit(1000);
  return rows.map((r) => r.id);
}

export async function voidMissionCodes(staffId: number, id: number): Promise<number> {
  return db.transaction(async (tx) => {
    const m = await singleUseMission(tx, id, true);
    const rows = await tx
      .update(missionCodes)
      .set({ voidedAt: new Date() })
      .where(and(eq(missionCodes.missionId, id), isNull(missionCodes.claimedAt), isNull(missionCodes.voidedAt)))
      .returning({ id: missionCodes.id });
    await writeAudit(tx, {
      staffId,
      action: 'mission.void_codes',
      entityType: 'mission',
      entityId: String(id),
      summary: `作廢任務「${m.title}」未使用的 ${rows.length} 張 QR code`,
      payload: { codeIds: rows.map((r) => r.id) },
    });
    return rows.length;
  });
}

async function openMissions<K extends MissionKind>(ex: Executor, kind: K, at = new Date()) {
  const rows = await ex
    .select()
    .from(missions)
    .where(and(eq(missions.kind, kind), eq(missions.active, true)));
  return rows.filter((m) => missionOpen(m, at)).map((m) => ({ ...m, config: normalizeMissionConfig(kind, m.config) as MissionConfigs[K] }));
}

export interface EventGrant {
  userId: number;
  missionTitle: string;
  points: number;
}

/** 完賽結算時呼叫：每個參賽任務各發一次，受每週上限限制 */
export async function grantEventMissions(tx: Tx, event: { id: number; name: string }, userIds: number[], at = new Date()): Promise<EventGrant[]> {
  const list = await openMissions(tx, 'event_participation', at);
  if (list.length === 0 || userIds.length === 0) return [];
  const weekStart = taipeiWeekStart(at);
  const grants: EventGrant[] = [];
  for (const userId of [...new Set(userIds)].sort((a, b) => a - b)) {
    await lockUser(tx, userId);
    for (const m of list) {
      const [used] = await tx
        .select({ points: sql<number>`coalesce(sum(${pointLedger.delta}), 0)::int` })
        .from(pointLedger)
        .where(and(eq(pointLedger.missionId, m.id), eq(pointLedger.userId, userId), gte(pointLedger.createdAt, weekStart)));
      const points = cappedGrant(m.points, m.config.weeklyCap, used?.points ?? 0);
      if (points === 0) continue;
      const done = await applyPoints(tx, {
        userId,
        delta: points,
        source: 'mission',
        refKey: `mission:${m.id}:event:${event.id}:user:${userId}`,
        reason: `${m.title}：${event.name}`,
        missionId: m.id,
        eventId: event.id,
      });
      if (done) grants.push({ userId, missionTitle: m.title, points });
    }
  }
  return grants;
}

/** 完賽結算時呼叫：這場設定的參賽點數，每位選手各發一次（同一人多條命也只發一次） */
export async function grantParticipationPoints(
  tx: Tx,
  event: { id: number; name: string; participationPoints: number },
  userIds: number[],
): Promise<EventGrant[]> {
  const points = event.participationPoints;
  if (points <= 0) return [];
  const grants: EventGrant[] = [];
  for (const userId of [...new Set(userIds)].sort((a, b) => a - b)) {
    const done = await applyPoints(tx, {
      userId,
      delta: points,
      source: 'event',
      refKey: `event:${event.id}:user:${userId}`,
      reason: `參加比賽：${event.name}`,
      eventId: event.id,
    });
    if (done) grants.push({ userId, missionTitle: '參加比賽', points });
  }
  return grants;
}

export function participationNotices(event: { id: number; name: string }, grants: EventGrant[]): NotificationInput[] {
  return grants.map((g) => ({
    userId: g.userId,
    title: '獲得點數',
    body: `參加「${event.name}」，獲得 ${g.points} 點，可以到點數商城兌換商品。`,
    eventId: null,
    url: '/shop',
  }));
}

export function eventGrantNotices(event: { id: number; name: string }, grants: EventGrant[]): NotificationInput[] {
  const byUser = new Map<number, number>();
  for (const g of grants) byUser.set(g.userId, (byUser.get(g.userId) ?? 0) + g.points);
  return [...byUser].map(([userId, points]) => ({
    userId,
    title: '獲得點數',
    body: `參加「${event.name}」完成任務，獲得 ${points} 點，可以到點數商城兌換商品。`,
    eventId: null,
    url: '/shop',
  }));
}

/* ---------- 註冊任務 ---------- */

/**
 * 發註冊任務的點數給這些人；已經從這個任務拿過點的人跳過
 * （例如任務改成自動發放前就掃碼領過，或重複週期的掃碼紀錄 refKey 不同）。
 */
async function grantSignup(tx: Tx, m: MissionRow, userIds: number[], at: Date): Promise<EventGrant[]> {
  if (userIds.length === 0) return [];
  const already = new Set(
    (
      await tx
        .selectDistinct({ userId: pointLedger.userId })
        .from(pointLedger)
        .where(and(eq(pointLedger.missionId, m.id), inArray(pointLedger.userId, userIds)))
    ).map((r) => r.userId),
  );
  const grants: EventGrant[] = [];
  for (const userId of [...new Set(userIds)].sort((a, b) => a - b)) {
    if (already.has(userId)) continue;
    const done = await applyPoints(tx, {
      userId,
      delta: m.points,
      source: 'mission',
      refKey: missionClaimKey(m.id, userId, 'none', at),
      reason: m.title,
      missionId: m.id,
    });
    if (done) grants.push({ userId, missionTitle: m.title, points: m.points });
  }
  return grants;
}

/** 選手第一次填完選手資料、或家長建立小孩帳號時呼叫：發所有進行中的註冊任務 */
export async function grantSignupMissions(tx: Tx, userId: number, at = new Date()): Promise<EventGrant[]> {
  const grants: EventGrant[] = [];
  for (const m of await openMissions(tx, 'signup', at)) grants.push(...(await grantSignup(tx, m, [userId], at)));
  return grants;
}

/** 新增、修改註冊任務後呼叫：補發給已經填完資料、還沒拿過的會員（小孩帳號建立時就算填完資料，也會補發） */
async function backfillSignupMission(tx: Tx, m: MissionRow, at = new Date()): Promise<EventGrant[]> {
  if (m.kind !== 'signup' || !missionOpen(m, at)) return [];
  const rows = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        sql`${users.profileCompletedAt} is not null`,
        sql`not exists (select 1 from ${pointLedger} where ${pointLedger.userId} = ${users.id} and ${pointLedger.missionId} = ${m.id})`,
      ),
    );
  return grantSignup(
    tx,
    m,
    rows.map((r) => r.id),
    at,
  );
}

function backfillNote(grants: EventGrant[]): string {
  return grants.length ? `，補發給 ${grants.length} 位會員共 ${grants.reduce((n, g) => n + g.points, 0)} 點` : '';
}

function backfillPayload(grants: EventGrant[]) {
  return grants.length ? { backfilledUserIds: grants.map((g) => g.userId) } : {};
}

export function signupNotices(grants: EventGrant[]): NotificationInput[] {
  return grants.map((g) => ({
    userId: g.userId,
    title: '獲得點數',
    body: `「${g.missionTitle}」送你 ${g.points} 點，可以到點數商城兌換商品。`,
    eventId: null,
    url: '/shop',
  }));
}

const INVALID_CODE = '這不是有效的任務 QR code';

async function claimSingleUseCode(tx: Tx, userId: number, missionId: number, codeId: number): Promise<MissionClaimResult> {
  const [c] = await tx.select().from(missionCodes).where(eq(missionCodes.id, codeId)).for('update');
  if (!c || c.missionId !== missionId) throw badRequest(INVALID_CODE);
  const [m] = await tx.select().from(missions).where(eq(missions.id, missionId));
  if (!m || m.kind !== 'qr_single_use') throw badRequest(INVALID_CODE);
  if (c.voidedAt) throw badRequest('這張 QR code 已經作廢');
  if (c.claimedByUserId !== null) throw conflict(c.claimedByUserId === userId ? '你已經掃過這張 QR code' : '這張 QR code 已經被使用過了');
  if (!missionOpen(m, new Date())) throw badRequest('這個任務目前不在進行期間');
  await tx.update(missionCodes).set({ claimedByUserId: userId, claimedAt: new Date() }).where(eq(missionCodes.id, c.id));
  const done = await applyPoints(tx, {
    userId,
    delta: m.points,
    source: 'mission',
    refKey: `mission:${m.id}:code:${c.id}`,
    reason: m.title,
    missionId: m.id,
  });
  if (!done) throw conflict('這張 QR code 已經被使用過了');
  return { missionTitle: m.title, points: m.points, balance: done.balance };
}

export async function claimQrMission(userId: number, raw: string): Promise<MissionClaimResult> {
  const parsed = parseMissionCode(raw);
  if (!parsed) throw badRequest(INVALID_CODE);
  if (parsed.codeId !== null) {
    const { missionId, codeId } = parsed;
    return db.transaction((tx) => claimSingleUseCode(tx, userId, missionId, codeId));
  }
  return db.transaction(async (tx) => {
    const [m] = await tx.select().from(missions).where(eq(missions.id, parsed.missionId)).for('update');
    if (!m || m.kind !== 'qr_scan' || !verifyMissionCode(parsed.code, m.id, m.qrSecret)) throw badRequest(INVALID_CODE);
    const now = new Date();
    if (!missionOpen(m, now)) throw badRequest('這個任務目前不在進行期間');
    const { totalLimit, repeat } = normalizeMissionConfig('qr_scan', m.config);
    if (totalLimit !== null) {
      const [claimed] = await tx.select({ n: count() }).from(pointLedger).where(eq(pointLedger.missionId, m.id));
      if ((claimed?.n ?? 0) >= totalLimit) throw badRequest('這個任務的名額已經領完了');
    }
    const done = await applyPoints(tx, {
      userId,
      delta: m.points,
      source: 'mission',
      refKey: missionClaimKey(m.id, userId, repeat, now),
      reason: m.title,
      missionId: m.id,
    });
    if (!done) throw conflict(repeat === 'none' ? '你已經領過這個任務的點數' : `你${MISSION_REPEAT_PERIODS[repeat]}已經領過這個任務的點數`);
    return { missionTitle: m.title, points: m.points, balance: done.balance };
  });
}

/* ---------- 商品 ---------- */

/** Read the current decoration asset so image replacements also appear in the shop. */
function productRows() {
  return db.select({
    ...getTableColumns(products),
    decorationImagePath: sql<string | null>`coalesce(${avatarFrames.animatedPath}, ${avatarFrames.staticPath}, ${customTitles.animatedPath}, ${customTitles.staticPath}, ${rankingBars.animatedPath}, ${rankingBars.staticPath})`,
    categoryName: productCategories.name,
    categorySort: productCategories.sort,
    categoryEnabled: productCategories.enabled,
  }).from(products)
    .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
    .leftJoin(avatarFrames, eq(products.avatarFrameId, avatarFrames.id))
    .leftJoin(customTitles, eq(products.customTitleId, customTitles.id))
    .leftJoin(rankingBars, eq(products.rankingBarId, rankingBars.id));
}

type ProductView = ProductRow & { decorationImagePath?: string | null; categoryName?: string | null };

const isDecorationProduct = (p: Pick<ProductRow, 'avatarFrameId' | 'customTitleId' | 'rankingBarId'>) => Boolean(p.avatarFrameId || p.customTitleId || p.rankingBarId);

const productImageUrl = (p: ProductView) => logoUrl(isDecorationProduct(p) ? p.decorationImagePath ?? null : p.imagePath);

/** 讀出組合包裡引用的商品，用來顯示品項名稱、圖片與計算組合包還能兌換幾份 */
async function bundleItemRows(rows: ProductRow[]): Promise<Map<number, ProductView>> {
  const ids = [...new Set(rows.flatMap((p) => p.bundleItems?.map((i) => i.productId) ?? []))];
  if (ids.length === 0) return new Map();
  const items = await productRows().where(inArray(products.id, ids));
  return new Map(items.map((i) => [i.id, i]));
}

function toBundleItems(p: ProductRow, items?: Map<number, ProductView>): BundleItem[] | null {
  if (!p.bundleItems) return null;
  return p.bundleItems.map((ref) => {
    const item = items?.get(ref.productId);
    return {
      productId: ref.productId,
      quantity: ref.quantity,
      name: item?.name ?? `#${ref.productId}`,
      imageUrl: item ? productImageUrl(item) : null,
      decoration: item ? isDecorationProduct(item) : false,
    };
  });
}

/** 組合包還能兌換幾份：受自己的庫存與每個品項的庫存限制；null 表示不限量 */
function bundleStock(p: ProductRow, items: Map<number, ProductView>): number | null {
  let stock = p.stock;
  for (const ref of p.bundleItems ?? []) {
    const item = items.get(ref.productId);
    if (!item || item.stock === null) continue;
    const n = Math.floor(item.stock / ref.quantity);
    stock = stock === null ? n : Math.min(stock, n);
  }
  return stock;
}

function toShopProduct(p: ProductView, items?: Map<number, ProductView>): ShopProduct {
  return {
    avatarFrameId: p.avatarFrameId,
    customTitleId: p.customTitleId,
    rankingBarId: p.rankingBarId,
    id: p.id,
    categoryId: p.categoryId,
    categoryName: p.categoryName ?? null,
    name: p.name,
    description: p.description,
    imageUrl: productImageUrl(p),
    cost: p.cost,
    stock: p.stock,
    perUserLimit: p.perUserLimit,
    bundleItems: toBundleItems(p, items),
  };
}

export async function listStaffProducts(staff?: { username: string }): Promise<StaffProduct[]> {
  const [all, bundlesOn] = await Promise.all([productRows().orderBy(desc(products.active), asc(products.sort), asc(products.id)), featureEnabledFor('shopBundles', staff)]);
  // 組合包功能關閉時，後台也看不到組合包（站長除外）
  const rows = bundlesOn ? all : all.filter((r) => !r.bundleItems);
  const items = new Map(rows.map((r) => [r.id, r]));
  const stats = await db
    .select({ productId: redemptions.productId, status: redemptions.status, n: count() })
    .from(redemptions)
    .where(ne(redemptions.status, 'cancelled'))
    .groupBy(redemptions.productId, redemptions.status);
  return rows.map((p) => {
    const mine = stats.filter((s) => s.productId === p.id);
    return {
      ...toShopProduct(p, items),
      active: p.active,
      categoryEnabled: p.categoryEnabled ?? false,
      voucherOnly: p.voucherOnly,
      sort: p.sort,
      redeemed: mine.reduce((sum, s) => sum + s.n, 0),
      pending: mine.find((s) => s.status === 'pending')?.n ?? 0,
    };
  });
}

export interface ProductInput {
  avatarFrameId?: string | null;
  customTitleId?: string | null;
  rankingBarId?: string | null;

  /** 上架（商城商品）前必須設定 */
  categoryId?: number | null;
  name: string;
  description: string;
  cost: number;
  stock: number | null;
  perUserLimit: number | null;
  active: boolean;
  voucherOnly?: boolean;
  sort: number;
  /** 組合包內容；null 表示一般商品 */
  bundleItems?: BundleItemInput[] | null;
}

const productAudit = (p: ProductRow) => ({ ...toShopProduct(p), bundleItems: p.bundleItems, active: p.active, voucherOnly: p.voucherOnly, sort: p.sort });

export const MAX_BUNDLE_ITEMS = 20;

/** 只供發券的商品必須是實體商品、不會上架、不用點數；商城商品至少 1 點 */
function checkProductUse<T extends Partial<ProductInput>>(p: T): T {
  if (p.bundleItems) {
    if (p.avatarFrameId || p.customTitleId || p.rankingBarId) throw badRequest('組合包不能直接綁定裝飾，請把裝飾商品加進組合包');
    if (p.voucherOnly) throw badRequest('組合包不能設為只供發券');
  }
  if (p.voucherOnly) {
    if (p.avatarFrameId || p.customTitleId || p.rankingBarId) throw badRequest('裝飾不能設為只供發券');
    return { ...p, active: false, cost: 0, perUserLimit: null };
  }
  if (p.cost !== undefined && p.cost < 1) throw badRequest('所需點數至少 1');
  return p;
}

async function lockProductDecoration(tx: Tx, p: Pick<ProductInput, 'avatarFrameId' | 'customTitleId' | 'rankingBarId'>) {
  if ([p.avatarFrameId, p.customTitleId, p.rankingBarId].filter(Boolean).length > 1) throw badRequest('每個商品只能綁定一個裝飾');
  if (p.avatarFrameId) {
    const [item] = await tx.select().from(avatarFrames).where(eq(avatarFrames.id, p.avatarFrameId)).for('update');
    if (!item?.enabled || !item.name) throw badRequest('請選擇已啟用的自訂裝飾');
  }
  if (p.customTitleId) {
    const [item] = await tx.select().from(customTitles).where(eq(customTitles.id, p.customTitleId)).for('update');
    if (!item?.enabled) throw badRequest('請選擇已啟用的自訂裝飾');
  }
  if (p.rankingBarId) {
    const [item] = await tx.select().from(rankingBars).where(eq(rankingBars.id, p.rankingBarId)).for('update');
    if (!item?.enabled) throw badRequest('請選擇已啟用的自訂裝飾');
  }
}

/**
 * 組合包內容：品項必須是已存在的一般商品（不能是組合包或自己），同一個商品只列一次；
 * 裝飾一份就夠，數量只能是 1；全部加起來至少 2 個才算組合包。
 * 被組合包引用的商品不能再變成組合包。
 */
async function checkBundle(tx: Tx, id: number | null, items: BundleItemInput[] | null | undefined) {
  if (!items) return;
  if (items.length === 0) throw badRequest('組合包至少要有一個品項');
  if (items.length > MAX_BUNDLE_ITEMS) throw badRequest(`組合包最多 ${MAX_BUNDLE_ITEMS} 個品項`);
  if (new Set(items.map((i) => i.productId)).size !== items.length) throw badRequest('組合包裡同一個商品只能列一次，請改數量');
  if (items.reduce((sum, i) => sum + i.quantity, 0) < 2) throw badRequest('組合包至少要包含 2 個商品');
  if (id !== null && items.some((i) => i.productId === id)) throw badRequest('組合包不能包含自己');
  const rows = await tx.select().from(products).where(inArray(products.id, items.map((i) => i.productId))).orderBy(asc(products.id)).for('share');
  for (const ref of items) {
    const item = rows.find((r) => r.id === ref.productId);
    if (!item) throw badRequest('組合包裡有找不到的商品');
    if (item.bundleItems) throw badRequest(`「${item.name}」本身是組合包，不能再放進組合包`);
    if (isDecorationProduct(item) && ref.quantity !== 1) throw badRequest(`裝飾「${item.name}」在組合包裡只能放 1 個`);
    if (isDecorationProduct(item)) await lockProductDecoration(tx, item);
  }
  if (id !== null) {
    const [parent] = await tx
      .select({ name: products.name })
      .from(products)
      .where(sql`${products.bundleItems} @> ${JSON.stringify([{ productId: id }])}::jsonb`)
      .limit(1);
    if (parent) throw badRequest(`這個商品已經放在組合包「${parent.name}」裡，不能再變成組合包`);
  }
}

/**
 * 上架到商城的商品必須有分類；新選的分類或剛上架時，分類必須存在且啟用。
 * 只供發券的商品不會上架，可以沒有分類。
 */
async function checkProductCategory(tx: Tx, p: Pick<ProductInput, 'active' | 'voucherOnly' | 'categoryId'>, recheck: boolean) {
  if (p.active && !p.voucherOnly && p.categoryId == null) throw badRequest('上架前請先選擇商品分類');
  if (p.categoryId == null || !recheck) return;
  const [c] = await tx.select().from(productCategories).where(eq(productCategories.id, p.categoryId)).for('share');
  if (!c) throw badRequest('找不到這個商品分類');
  if (!c.enabled) throw badRequest(`分類「${c.name}」已停用，請選擇其他分類`);
}

export async function createProduct(staffId: number, input: ProductInput, staff?: { username: string }) {
  return db.transaction(async (tx) => {
    if (input.bundleItems && !(await featureEnabledFor('shopBundles', staff, tx))) throw notFound('找不到此 API');
    input = checkProductUse(input);
    await checkProductCategory(tx, input, true);
    await lockProductDecoration(tx, input);
    await checkBundle(tx, null, input.bundleItems);
    const [row] = await tx.insert(products).values(input).returning();
    await writeAudit(tx, {
      staffId,
      action: 'product.create',
      entityType: 'product',
      entityId: String(row!.id),
      summary: row!.voucherOnly ? `新增只供發券的商品「${row!.name}」` : `新增${row!.bundleItems ? '組合包' : '商品'}「${row!.name}」${row!.cost} 點${row!.active ? '，已上架' : ''}`,
      payload: productAudit(row!),
    });
    return row!;
  });
}

export async function updateProduct(staffId: number, id: number, input: Partial<ProductInput> & { imagePath?: string | null }, staff?: { username: string }) {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(products).where(eq(products.id, id)).for('update');
    if (!before) throw notFound('找不到這個商品');
    if ((before.bundleItems || input.bundleItems) && !(await featureEnabledFor('shopBundles', staff, tx))) throw notFound('找不到這個商品');
    if (before.voucherOnly && input.active === true && input.voucherOnly !== false) throw badRequest('只供發券的商品不會上架到商城');
    const merged = checkProductUse({ ...before, ...input });
    if (merged.voucherOnly) Object.assign(input, { active: false, cost: 0, perUserLimit: null });
    const categoryChanged = input.categoryId !== undefined && input.categoryId !== before.categoryId;
    await checkProductCategory(tx, merged, categoryChanged || (Boolean(merged.active) && !before.active));
    if (['avatarFrameId', 'customTitleId', 'rankingBarId'].some((key) => key in input) || input.active === true) await lockProductDecoration(tx, { ...before, ...input });
    if (input.bundleItems !== undefined || input.active === true) await checkBundle(tx, id, merged.bundleItems);
    const [row] = await tx
      .update(products)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(products.id, id))
      .returning();
    const toggled = input.active !== undefined && input.active !== before.active;
    await writeAudit(tx, {
      staffId,
      action: 'product.update',
      entityType: 'product',
      entityId: String(id),
      summary: toggled ? `${row!.active ? '上架' : '下架'}商品「${row!.name}」` : `修改商品「${row!.name}」`,
      payload: { before: productAudit(before), after: productAudit(row!) },
    });
    return { before, after: row! };
  });
}

/* ---------- 商品分類 ---------- */

export async function listStaffProductCategories(): Promise<StaffProductCategory[]> {
  const rows = await db
    .select({
      ...getTableColumns(productCategories),
      products: sql<number>`count(${products.id})::int`,
      listed: sql<number>`count(${products.id}) filter (where ${products.active})::int`,
    })
    .from(productCategories)
    .leftJoin(products, eq(products.categoryId, productCategories.id))
    .groupBy(productCategories.id)
    .orderBy(desc(productCategories.enabled), asc(productCategories.sort), asc(productCategories.id));
  return rows.map((c) => ({ id: c.id, name: c.name, sort: c.sort, enabled: c.enabled, products: c.products, listed: c.listed }));
}

const categoryAudit = (c: CategoryRow) => ({ id: c.id, name: c.name, sort: c.sort, enabled: c.enabled });

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === '23505' || e?.cause?.code === '23505';
}

async function checkCategoryName(tx: Tx, name: string, exceptId?: number) {
  const [dup] = await tx
    .select({ id: productCategories.id })
    .from(productCategories)
    .where(and(sql`lower(${productCategories.name}) = lower(${name})`, exceptId === undefined ? undefined : ne(productCategories.id, exceptId)));
  if (dup) throw conflict(`已經有名為「${name}」的分類`);
}

export async function createProductCategory(staffId: number, input: ProductCategoryInput) {
  return db
    .transaction(async (tx) => {
      await checkCategoryName(tx, input.name);
      const [row] = await tx.insert(productCategories).values(input).returning();
      await writeAudit(tx, {
        staffId,
        action: 'product-category.create',
        entityType: 'product-category',
        entityId: String(row!.id),
        summary: `新增商品分類「${row!.name}」${row!.enabled ? '' : '（停用）'}`,
        payload: categoryAudit(row!),
      });
      return row!;
    })
    .catch((err) => {
      if (isUniqueViolation(err)) throw conflict(`已經有名為「${input.name}」的分類`);
      throw err;
    });
}

export async function updateProductCategory(staffId: number, id: number, input: Partial<ProductCategoryInput>) {
  return db
    .transaction(async (tx) => {
      const [before] = await tx.select().from(productCategories).where(eq(productCategories.id, id)).for('update');
      if (!before) throw notFound('找不到這個商品分類');
      if (input.name !== undefined) await checkCategoryName(tx, input.name, id);
      const [row] = await tx
        .update(productCategories)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(productCategories.id, id))
        .returning();
      const toggled = input.enabled !== undefined && input.enabled !== before.enabled;
      const renamed = input.name !== undefined && input.name !== before.name;
      await writeAudit(tx, {
        staffId,
        action: 'product-category.update',
        entityType: 'product-category',
        entityId: String(id),
        summary: toggled
          ? `${row!.enabled ? '啟用' : '停用'}商品分類「${row!.name}」`
          : renamed
            ? `商品分類「${before.name}」改名為「${row!.name}」`
            : `修改商品分類「${row!.name}」`,
        payload: { before: categoryAudit(before), after: categoryAudit(row!) },
      });
      return row!;
    })
    .catch((err) => {
      if (isUniqueViolation(err)) throw conflict(`已經有名為「${input.name}」的分類`);
      throw err;
    });
}

/** 只能刪除沒有商品使用的分類；有商品的分類請先把商品改到其他分類，或改成停用 */
export async function deleteProductCategory(staffId: number, id: number) {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(productCategories).where(eq(productCategories.id, id)).for('update');
    if (!before) throw notFound('找不到這個商品分類');
    const [used] = await tx.select({ n: count() }).from(products).where(eq(products.categoryId, id));
    if (used!.n > 0) throw conflict(`還有 ${used!.n} 個商品使用分類「${before.name}」，請先把商品改到其他分類，或改成停用`);
    await tx.delete(productCategories).where(eq(productCategories.id, id));
    await writeAudit(tx, {
      staffId,
      action: 'product-category.delete',
      entityType: 'product-category',
      entityId: String(id),
      summary: `刪除商品分類「${before.name}」`,
      payload: categoryAudit(before),
    });
  });
}

/* ---------- 兌換 ---------- */

function toRedemption(r: RedemptionRow): Redemption {
  return {
    id: r.id,
    productId: r.productId,
    productName: r.productName,
    cost: r.cost,
    status: r.status,
    issued: r.issuedByStaffId !== null,
    issueNote: r.issueNote,
    createdAt: r.createdAt.toISOString(),
    fulfilledAt: r.fulfilledAt?.toISOString() ?? null,
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
    cancelReason: r.cancelReason,
    bundleItems: r.bundleItems?.map((i) => ({ productId: i.productId, name: i.name, quantity: i.quantity, decoration: i.decoration })) ?? null,
  };
}

type DecorationRef = Pick<ProductRow, 'avatarFrameId' | 'customTitleId' | 'rankingBarId'>;

async function ownsDecoration(tx: Tx, userId: number, p: DecorationRef): Promise<boolean> {
  if (p.avatarFrameId) {
    const [owned] = await tx.select().from(userAvatarFrames).where(and(eq(userAvatarFrames.userId, userId), eq(userAvatarFrames.frameId, p.avatarFrameId)));
    if (owned) return true;
  }
  if (p.customTitleId) {
    const [owned] = await tx.select().from(userCustomTitles).where(and(eq(userCustomTitles.userId, userId), eq(userCustomTitles.titleId, p.customTitleId)));
    if (owned) return true;
  }
  if (p.rankingBarId) {
    const [owned] = await tx.select().from(userRankingBars).where(and(eq(userRankingBars.userId, userId), eq(userRankingBars.barId, p.rankingBarId)));
    if (owned) return true;
  }
  return false;
}

/** 兌換到的裝飾直接收進選手的收藏並套用 */
async function grantDecoration(tx: Tx, userId: number, p: DecorationRef) {
  if (p.avatarFrameId) {
    await tx.insert(userAvatarFrames).values({ userId, frameId: p.avatarFrameId });
    await tx.update(users).set({ equippedFrameId: p.avatarFrameId }).where(eq(users.id, userId));
  }
  if (p.customTitleId) {
    await tx.insert(userCustomTitles).values({ userId, titleId: p.customTitleId });
    await tx.update(users).set({ equippedDecorationTitleId: p.customTitleId }).where(eq(users.id, userId));
  }
  if (p.rankingBarId) {
    await wearRedeemedRankingBar(tx, userId, p.rankingBarId);
  }
}

/** 取消組合包時收回裡面的裝飾；正在使用就卸下 */
async function revokeDecoration(tx: Tx, userId: number, p: DecorationRef) {
  if (p.avatarFrameId) {
    await tx.delete(userAvatarFrames).where(and(eq(userAvatarFrames.userId, userId), eq(userAvatarFrames.frameId, p.avatarFrameId)));
    await tx.update(users).set({ equippedFrameId: null }).where(and(eq(users.id, userId), eq(users.equippedFrameId, p.avatarFrameId)));
  }
  if (p.customTitleId) {
    await tx.delete(userCustomTitles).where(and(eq(userCustomTitles.userId, userId), eq(userCustomTitles.titleId, p.customTitleId)));
    await tx.update(users).set({ equippedDecorationTitleId: null }).where(and(eq(users.id, userId), eq(users.equippedDecorationTitleId, p.customTitleId)));
  }
  if (p.rankingBarId) {
    await tx.delete(userRankingBars).where(and(eq(userRankingBars.userId, userId), eq(userRankingBars.barId, p.rankingBarId)));
    await takeOffRankingBar(tx, p.rankingBarId, userId);
  }
}

/**
 * 鎖住組合包裡的品項並檢查庫存與裝飾；照商品編號順序上鎖，避免同時兌換互相卡住。
 * 品項不用上架，也不看品項自己的每人上限，只看組合包的設定。
 */
async function lockBundleItems(tx: Tx, userId: number, bundle: ProductRow): Promise<{ row: ProductRow; quantity: number }[]> {
  const refs = bundle.bundleItems ?? [];
  const rows = await tx.select().from(products).where(inArray(products.id, refs.map((r) => r.productId))).orderBy(asc(products.id)).for('update');
  const out: { row: ProductRow; quantity: number }[] = [];
  for (const ref of refs) {
    const row = rows.find((r) => r.id === ref.productId);
    if (!row) throw badRequest('這個組合包的內容有誤，請洽工作人員');
    if (isDecorationProduct(row)) {
      await lockProductDecoration(tx, row).catch(() => {
        throw badRequest(`組合包裡的「${row.name}」目前無法兌換`);
      });
      if (await ownsDecoration(tx, userId, row)) throw badRequest(`你已經擁有組合包裡的「${row.name}」`);
    }
    if (row.stock !== null && row.stock < ref.quantity) throw badRequest(`組合包裡的「${row.name}」已經兌換完了`);
    out.push({ row, quantity: ref.quantity });
  }
  return out;
}

export async function redeem(userId: number, productId: number): Promise<Redemption> {
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(products).where(eq(products.id, productId)).for('update');
    if (!p?.active) throw badRequest('這個商品目前沒有上架');
    const [category] = p.categoryId === null ? [] : await tx.select({ enabled: productCategories.enabled }).from(productCategories).where(eq(productCategories.id, p.categoryId)).for('share');
    if (!category?.enabled) throw badRequest('這個商品目前沒有上架');
    if (p.bundleItems && !(await featureEnabled('shopBundles', tx))) throw badRequest('組合包目前沒有開放兌換');
    await lockProductDecoration(tx, p);
    const decoration = isDecorationProduct(p);
    const [buyer] = await tx.select({ shop: users.pointBalance, bonus: users.bonusBalance }).from(users).where(eq(users.id, userId)).for('update');
    if (!buyer) throw notFound('找不到這位選手');
    if (decoration && (await ownsDecoration(tx, userId, p))) throw badRequest('你已經擁有此裝飾');
    if (p.stock !== null && p.stock <= 0) throw badRequest('這個商品已經兌換完了');
    const items = p.bundleItems ? await lockBundleItems(tx, userId, p) : [];
    if (p.perUserLimit !== null) {
      const [mine] = await tx
        .select({ n: count() })
        .from(redemptions)
        .where(and(eq(redemptions.userId, userId), eq(redemptions.productId, p.id), ne(redemptions.status, 'cancelled'), isNull(redemptions.issuedByStaffId)));
      if ((mine?.n ?? 0) >= p.perUserLimit) throw badRequest(`這個商品每人最多兌換 ${p.perUserLimit} 個`);
    }
    // 組合包只有裝飾就跟裝飾一樣立即完成；有實體品項就要到櫃台一次領取
    const instant = p.bundleItems ? items.every((i) => isDecorationProduct(i.row)) : decoration;
    // 虛擬商品先扣獎勵點數，不夠再扣商城點數；實體商品只能用商城點數
    const spend = instant ? splitSpend(p.cost, buyer.bonus) : { bonus: 0, shop: p.cost };
    if (spend.shop > buyer.shop) {
      if (instant) throw badRequest(`點數不足，目前有點數 ${buyer.shop} 點、獎勵點數 ${buyer.bonus} 點`);
      throw badRequest(buyer.bonus > 0 ? `點數不足，目前只有 ${buyer.shop} 點；獎勵點數不能兌換實體商品` : `點數不足，目前只有 ${buyer.shop} 點`);
    }
    const snapshot: RedemptionBundleSnapshot[] | null = p.bundleItems
      ? items.map(({ row, quantity }) => ({
          productId: row.id,
          name: row.name,
          quantity,
          decoration: isDecorationProduct(row),
          avatarFrameId: row.avatarFrameId,
          customTitleId: row.customTitleId,
          rankingBarId: row.rankingBarId,
        }))
      : null;
    const [row] = await tx
      .insert(redemptions)
      .values({ userId, productId: p.id, productName: p.name, cost: p.cost, bonusCost: spend.bonus, status: instant ? 'fulfilled' : 'pending', fulfilledAt: instant ? new Date() : null, bundleItems: snapshot })
      .returning();
    if (spend.bonus > 0) await applyPoints(tx, {
      userId,
      delta: -spend.bonus,
      wallet: 'bonus',
      source: 'redemption',
      refKey: `redemption:${row!.id}:bonus`,
      reason: `兌換「${p.name}」`,
      redemptionId: row!.id,
    });
    if (spend.shop > 0) await applyPoints(tx, {
      userId,
      delta: -spend.shop,
      source: 'redemption',
      refKey: `redemption:${row!.id}`,
      reason: `兌換「${p.name}」`,
      redemptionId: row!.id,
    });
    await grantDecoration(tx, userId, p);
    for (const { row: item, quantity } of items) {
      if (isDecorationProduct(item)) await grantDecoration(tx, userId, item);
      if (item.stock !== null) await tx.update(products).set({ stock: item.stock - quantity }).where(eq(products.id, item.id));
    }
    if (p.stock !== null) await tx.update(products).set({ stock: p.stock - 1 }).where(eq(products.id, p.id));
    return toRedemption(row!);
  });
}

/** 兌換單只能由工作人員取消；選手兌換後無法自行取消 */
export async function cancelRedemption(redemptionId: number, by: { staffId: number; reason: string }): Promise<Redemption> {
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(redemptions).where(eq(redemptions.id, redemptionId)).for('update');
    if (!r) throw notFound('找不到這張兌換單');
    if (r.status !== 'pending') throw badRequest(r.status === 'fulfilled' ? '已領取的兌換單不能取消' : '這張兌換單已經取消了');
    const reason = by.reason.trim();
    if (!reason) throw badRequest('請填寫取消原因');
    const [p] = r.productId === null ? [] : await tx.select().from(products).where(eq(products.id, r.productId)).for('update');
    if (p && p.stock !== null) await tx.update(products).set({ stock: p.stock + 1 }).where(eq(products.id, p.id));
    // 組合包：補回各品項庫存，並收回已經發出的裝飾
    if (r.bundleItems) {
      const items = await tx.select().from(products).where(inArray(products.id, r.bundleItems.map((i) => i.productId))).orderBy(asc(products.id)).for('update');
      for (const snap of r.bundleItems) {
        const item = items.find((i) => i.id === snap.productId);
        if (item && item.stock !== null) await tx.update(products).set({ stock: item.stock + snap.quantity }).where(eq(products.id, item.id));
        if (snap.decoration) await revokeDecoration(tx, r.userId, snap);
      }
    }
    const [row] = await tx
      .update(redemptions)
      .set({ status: 'cancelled', cancelledAt: new Date(), cancelledByStaffId: by.staffId, cancelReason: reason })
      .where(eq(redemptions.id, r.id))
      .returning();
    // 後台發送的兌換券沒有扣點，取消時也不用退點；照原本的錢包退回
    if (r.bonusCost > 0) await applyPoints(tx, {
      userId: r.userId,
      delta: r.bonusCost,
      wallet: 'bonus',
      source: 'refund',
      refKey: `refund:${r.id}:bonus`,
      reason: `取消兌換「${r.productName}」：${reason}`,
      redemptionId: r.id,
      staffId: by.staffId,
    });
    if (r.cost - r.bonusCost > 0) await applyPoints(tx, {
      userId: r.userId,
      delta: r.cost - r.bonusCost,
      source: 'refund',
      refKey: `refund:${r.id}`,
      reason: `取消兌換「${r.productName}」：${reason}`,
      redemptionId: r.id,
      staffId: by.staffId,
    });
    await writeAudit(tx, {
      staffId: by.staffId,
      action: 'redemption.cancel',
      entityType: 'redemption',
      entityId: String(r.id),
      summary: r.cost > 0 ? `取消兌換單 #${r.id}「${r.productName}」，退回 ${r.cost} 點：${reason}` : `作廢兌換券 #${r.id}「${r.productName}」：${reason}`,
      payload: { userId: r.userId, cost: r.cost, reason },
    });
    return toRedemption(row!);
  });
}

/** 櫃台交付：可以掃領取碼，也可以從清單直接指定 */
export async function fulfillRedemption(staffId: number, target: { code: string } | { id: number }): Promise<StaffRedemption> {
  const id = 'id' in target ? target.id : verifyRedemptionCode(target.code);
  if (!id) throw badRequest('這不是有效的領取碼');
  await db.transaction(async (tx) => {
    const [r] = await tx.select().from(redemptions).where(eq(redemptions.id, id)).for('update');
    if (!r) throw notFound('找不到這張兌換單');
    if (r.status === 'fulfilled') throw conflict(`這張兌換單已在 ${r.fulfilledAt!.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })} 領取過`);
    if (r.status === 'cancelled') throw badRequest('這張兌換單已經取消，點數已退回');
    await tx.update(redemptions).set({ status: 'fulfilled', fulfilledAt: new Date(), fulfilledByStaffId: staffId }).where(eq(redemptions.id, id));
    await writeAudit(tx, {
      staffId,
      action: 'redemption.fulfill',
      entityType: 'redemption',
      entityId: String(id),
      summary: `交付兌換單 #${id}「${r.productName}」`,
      payload: { userId: r.userId, productId: r.productId, cost: r.cost },
    });
  });
  const [row] = await listStaffRedemptions({ id });
  return row!;
}

/** 後台發送兌換券：不扣點；從實體商品清單選（只供發券或商城的商品都可以），會扣庫存 */
export async function issueVouchers(staffId: number, input: IssueVoucherInput): Promise<Redemption[]> {
  const note = input.note.trim();
  if (!note) throw badRequest('請填寫發送原因');
  const notice: NotificationInput[] = [];
  const rows = await db.transaction(async (tx) => {
    const [user] = await tx.select({ id: users.id, name: users.displayName }).from(users).where(eq(users.id, input.userId));
    if (!user) throw notFound('找不到這位選手');
    const [p] = await tx.select().from(products).where(eq(products.id, input.productId)).for('update');
    if (!p) throw notFound('找不到這個商品');
    if (isDecorationProduct(p)) throw badRequest('裝飾類商品不能發送兌換券');
    if (p.bundleItems) throw badRequest('組合包不能發送兌換券，請分別發送裡面的商品');
    if (p.stock !== null) {
      if (p.stock < input.quantity) throw badRequest(`「${p.name}」庫存只剩 ${p.stock} 個`);
      await tx.update(products).set({ stock: p.stock - input.quantity }).where(eq(products.id, p.id));
    }
    const productId = p.id;
    const name = p.name;
    const inserted = await tx
      .insert(redemptions)
      .values(Array.from({ length: input.quantity }, () => ({ userId: user.id, productId, productName: name, cost: 0, status: 'pending' as const, issuedByStaffId: staffId, issueNote: note })))
      .returning();
    const ids = inserted.map((r) => `#${r.id}`).join('、');
    await writeAudit(tx, {
      staffId,
      action: 'redemption.issue',
      entityType: 'redemption',
      entityId: String(inserted[0]!.id),
      summary: `發送兌換券「${name}」×${input.quantity} 給 ${user.name}（${ids}）：${note}`,
      payload: { userId: user.id, productId, name, quantity: input.quantity, note, ids: inserted.map((r) => r.id) },
    });
    notice.push({
      userId: user.id,
      title: '收到兌換券',
      body: `你收到「${name}」兌換券${input.quantity > 1 ? ` ${input.quantity} 張` : ''}，到「我的兌換券」出示領取碼即可領取。`,
      eventId: null,
      url: '/vouchers',
    });
    await createNotifications(tx, notice);
    return inserted;
  });
  await sendPush(notice);
  return rows.map(toRedemption);
}

/** 我的兌換券：待領取的排前面，其餘依時間由新到舊 */
export async function memberVouchers(userId: number): Promise<Redemption[]> {
  const rows = await db
    .select()
    .from(redemptions)
    .where(eq(redemptions.userId, userId))
    .orderBy(sql`${redemptions.status} = 'pending' desc`, desc(redemptions.createdAt))
    .limit(100);
  return rows.map(toRedemption);
}

export async function memberRedemption(userId: number, id: number) {
  const [r] = await db.select().from(redemptions).where(and(eq(redemptions.id, id), eq(redemptions.userId, userId)));
  if (!r) throw notFound('找不到這張兌換單');
  return r;
}

const issuedBy = alias(staffAccounts, 'issued_by');
const fulfilledBy = alias(staffAccounts, 'fulfilled_by');
const cancelledBy = alias(staffAccounts, 'cancelled_by');

export async function listStaffRedemptions(filter: {
  status?: RedemptionStatus;
  id?: number;
  limit?: number;
  /** true 只列後台發送的兌換券 */
  issued?: boolean;
  /** 選手名稱、選手編號或品項名稱 */
  q?: string;
  newestFirst?: boolean;
}): Promise<StaffRedemption[]> {
  const where: SQL[] = [];
  if (filter.status) where.push(eq(redemptions.status, filter.status));
  if (filter.id) where.push(eq(redemptions.id, filter.id));
  if (filter.issued) where.push(sql`${redemptions.issuedByStaffId} is not null`);
  if (filter.q) {
    const like = `%${filter.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(users.displayName, like), ilike(users.memberNo, like), ilike(redemptions.productName, like))!);
  }
  const rows = await db
    .select({ r: redemptions, memberNo: users.memberNo, userName: users.displayName, issuedByName: issuedBy.displayName, fulfilledByName: fulfilledBy.displayName, cancelledByName: cancelledBy.displayName })
    .from(redemptions)
    .innerJoin(users, eq(redemptions.userId, users.id))
    .leftJoin(issuedBy, eq(redemptions.issuedByStaffId, issuedBy.id))
    .leftJoin(fulfilledBy, eq(redemptions.fulfilledByStaffId, fulfilledBy.id))
    .leftJoin(cancelledBy, eq(redemptions.cancelledByStaffId, cancelledBy.id))
    .where(and(...where))
    .orderBy(filter.status === 'pending' && !filter.newestFirst ? asc(redemptions.createdAt) : desc(redemptions.createdAt))
    .limit(filter.limit ?? 100);
  return rows.map((x) => ({
    ...toRedemption(x.r),
    userId: x.r.userId,
    memberNo: x.memberNo,
    userName: x.userName,
    issuedByName: x.issuedByName,
    fulfilledByName: x.fulfilledByName,
    cancelledByName: x.cancelledByName,
  }));
}

/* ---------- 選手端 ---------- */

export async function shopOverview(userId: number | null): Promise<ShopOverview> {
  const [rows, active, user, mine, bundlesOn] = await Promise.all([
    productRows().where(and(eq(products.active, true), eq(productCategories.enabled, true))).orderBy(asc(products.sort), asc(products.id)),
    Promise.all([
      openMissions(db, 'event_participation'),
      openMissions(db, 'qr_scan'),
      openMissions(db, 'qr_single_use'),
      openMissions(db, 'manual'),
      openMissions(db, 'signup'),
    ]),
    userId ? db.select({ balance: users.pointBalance, bonus: users.bonusBalance }).from(users).where(eq(users.id, userId)) : Promise.resolve([]),
    userId ? db.select().from(redemptions).where(eq(redemptions.userId, userId)).orderBy(desc(redemptions.createdAt)).limit(30) : Promise.resolve([]),
    featureEnabled('shopBundles'),
  ]);
  // 組合包功能關閉時，商城不列出組合包
  const items = bundlesOn ? rows : rows.filter((p) => !p.bundleItems);
  const counts = new Map<number, number>();
  for (const r of mine) if (r.status !== 'cancelled' && r.productId !== null && r.issuedByStaffId === null) counts.set(r.productId, (counts.get(r.productId) ?? 0) + 1);
  const listed = [...active[4], ...active[0], ...active[1], ...active[2], ...active[3]].filter((m) => m.listed);
  // 掃碼任務：不重複的領過就算，重複的看這一期領過沒；註冊任務：拿過點就算；參賽、一次性 QR、其他活動都不算
  const scans = active[1].filter((m) => m.listed);
  const done = new Set<number>();
  if (userId && scans.length > 0) {
    const now = new Date();
    const keys = new Map(scans.map((m) => [missionClaimKey(m.id, userId, m.config.repeat, now), m.id]));
    const rows = await db
      .select({ refKey: pointLedger.refKey })
      .from(pointLedger)
      .where(and(eq(pointLedger.userId, userId), inArray(pointLedger.refKey, [...keys.keys()])));
    for (const r of rows) done.add(keys.get(r.refKey)!);
  }
  const signups = active[4].filter((m) => m.listed).map((m) => m.id);
  if (userId && signups.length > 0) {
    const rows = await db
      .selectDistinct({ missionId: pointLedger.missionId })
      .from(pointLedger)
      .where(and(eq(pointLedger.userId, userId), inArray(pointLedger.missionId, signups)));
    for (const r of rows) done.add(r.missionId!);
  }
  const bundleItems = await bundleItemRows(items);
  const categories = new Map<number, ProductCategory>();
  for (const p of items) if (p.categoryId !== null && !categories.has(p.categoryId)) categories.set(p.categoryId, { id: p.categoryId, name: p.categoryName!, sort: p.categorySort! });
  return {
    signedIn: userId !== null,
    balance: user[0]?.balance ?? 0,
    bonusBalance: user[0]?.bonus ?? 0,
    categories: [...categories.values()].sort((a, b) => a.sort - b.sort || a.id - b.id),
    products: items.map((p) => ({ ...toShopProduct(p, bundleItems), stock: p.bundleItems ? bundleStock(p, bundleItems) : p.stock, mine: counts.get(p.id) ?? 0 })),
    missions: listed.map((m) => ({ ...toMissionView(m), completed: done.has(m.id) })),
    redemptions: mine.map(toRedemption),
  };
}

const MEMBER_LEDGER_PAGE_SIZE = 20;

export async function memberLedger(userId: number, page = 1) {
  const where = eq(pointLedger.userId, userId);
  const [counted] = await db.select({ total: sql<number>`count(*)::int` }).from(pointLedger).where(where);
  const total = counted?.total ?? 0;
  const rows = await db
    .select()
    .from(pointLedger)
    .where(where)
    .orderBy(desc(pointLedger.id))
    .limit(MEMBER_LEDGER_PAGE_SIZE)
    .offset((page - 1) * MEMBER_LEDGER_PAGE_SIZE);
  return {
    items: rows.map((r) => ({ id: r.id, delta: r.delta, balanceAfter: r.balanceAfter, wallet: r.wallet, source: r.source, reason: r.reason, createdAt: r.createdAt.toISOString() })),
    total,
    page,
    pageSize: MEMBER_LEDGER_PAGE_SIZE,
  };
}

/* ---------- 後台稽核 ---------- */

export const LEDGER_PAGE_SIZE = 40;

export interface LedgerFilter {
  q?: string;
  userId?: number;
  source?: PointSource;
  missionId?: number;
  from?: Date;
  to?: Date;
  page?: number;
}

const ledgerStaff = alias(staffAccounts, 'ledger_staff');

function ledgerWhere(f: LedgerFilter) {
  const where: SQL[] = [];
  if (f.userId) where.push(eq(pointLedger.userId, f.userId));
  if (f.source) where.push(eq(pointLedger.source, f.source));
  if (f.missionId) where.push(eq(pointLedger.missionId, f.missionId));
  if (f.from) where.push(gte(pointLedger.createdAt, f.from));
  if (f.to) where.push(lt(pointLedger.createdAt, f.to));
  if (f.q) {
    const like = `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(users.displayName, like), ilike(users.memberNo, like))!);
  }
  return where.length > 0 ? and(...where) : undefined;
}

export async function staffLedger(f: LedgerFilter) {
  const page = f.page ?? 1;
  const where = ledgerWhere(f);
  const [counted] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(pointLedger)
    .innerJoin(users, eq(pointLedger.userId, users.id))
    .leftJoin(missions, eq(pointLedger.missionId, missions.id))
    .leftJoin(events, eq(pointLedger.eventId, events.id))
    .leftJoin(ledgerStaff, eq(pointLedger.staffId, ledgerStaff.id))
    .where(where);
  const total = counted?.total ?? 0;
  const rows = await db
    .select({
      l: pointLedger,
      memberNo: users.memberNo,
      userName: users.displayName,
      missionTitle: missions.title,
      eventName: events.name,
      staffName: ledgerStaff.displayName,
    })
    .from(pointLedger)
    .innerJoin(users, eq(pointLedger.userId, users.id))
    .leftJoin(missions, eq(pointLedger.missionId, missions.id))
    .leftJoin(events, eq(pointLedger.eventId, events.id))
    .leftJoin(ledgerStaff, eq(pointLedger.staffId, ledgerStaff.id))
    .where(where)
    .orderBy(desc(pointLedger.id))
    .limit(LEDGER_PAGE_SIZE)
    .offset((page - 1) * LEDGER_PAGE_SIZE);
  return {
    items: rows.map(({ l, ...x }) => ({
      id: l.id,
      delta: l.delta,
      balanceAfter: l.balanceAfter,
      wallet: l.wallet,
      source: l.source,
      reason: l.reason,
      createdAt: l.createdAt.toISOString(),
      userId: l.userId,
      memberNo: x.memberNo,
      userName: x.userName,
      missionId: l.missionId,
      missionTitle: x.missionTitle,
      eventId: l.eventId,
      eventName: x.eventName,
      redemptionId: l.redemptionId,
      staffName: x.staffName,
      refKey: l.refKey,
      hash: l.hash,
    })),
    total,
    page,
    pageSize: LEDGER_PAGE_SIZE,
  };
}

export async function adjustPoints(input: { staffId: number; userId: number; delta: number; reason: string }) {
  const reason = input.reason.trim();
  if (!reason) throw badRequest('請填寫調整原因');
  return db.transaction(async (tx) => {
    const done = await applyPoints(tx, {
      userId: input.userId,
      delta: input.delta,
      source: 'adjust',
      refKey: `adjust:${randomToken(12)}`,
      reason,
      staffId: input.staffId,
    });
    const user = await lockUser(tx, input.userId);
    await writeAudit(tx, {
      staffId: input.staffId,
      action: 'points.adjust',
      entityType: 'user',
      entityId: String(input.userId),
      summary: `${user.displayName} 點數 ${input.delta > 0 ? '+' : ''}${input.delta}：${reason}`,
      payload: { userId: input.userId, delta: input.delta, reason, ledgerId: done!.entry.id, balance: done!.balance },
    });
    return done!;
  });
}