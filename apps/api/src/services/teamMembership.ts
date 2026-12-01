import { MAX_VICE_CAPTAINS, type MyTeamRequest, type TeamJoinRequest } from '@funplanet/shared';
import { and, asc, count, eq, ne } from 'drizzle-orm';
import { db, type Executor, type Tx } from '../db/client.js';
import { teamJoinRequests, teams, users } from '../db/schema.js';
import { badRequest, conflict, forbidden, notFound } from '../http.js';
import { avatarOf, moveToTeam } from './members.js';
import { createNotifications, sendPush, type NotificationInput } from './notify.js';
import { isFull, memberCount } from './teamGuild.js';

const TEAM_URL = '/account?tab=team';

function note(userId: number, title: string, body: string): NotificationInput {
  return { userId, title, body, eventId: null, url: TEAM_URL };
}

/** 寫入通知後提交交易，再推播 */
async function withNotes<T>(work: (tx: Tx, notes: NotificationInput[]) => Promise<T>): Promise<T> {
  const notes: NotificationInput[] = [];
  const result = await db.transaction(async (tx) => {
    const value = await work(tx, notes);
    await createNotifications(tx, notes);
    return value;
  });
  await sendPush(notes);
  return result;
}

async function lockUser(tx: Tx, userId: number) {
  const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
  if (!user) throw notFound('找不到這位選手');
  return user;
}

/** 選手自己送出、還在等審核的申請 */
export async function myTeamRequest(userId: number): Promise<MyTeamRequest | null> {
  const [row] = await db
    .select({ teamId: teams.id, teamName: teams.name, createdAt: teamJoinRequests.createdAt })
    .from(teamJoinRequests)
    .innerJoin(teams, eq(teams.id, teamJoinRequests.teamId))
    .where(eq(teamJoinRequests.userId, userId));
  return row ? { teamId: row.teamId, teamName: row.teamName, createdAt: row.createdAt.toISOString() } : null;
}

/** 等這支戰隊審核的申請，先送出的排前面 */
export async function pendingRequests(teamId: number): Promise<TeamJoinRequest[]> {
  const rows = await db
    .select({ id: teamJoinRequests.id, createdAt: teamJoinRequests.createdAt, user: { id: users.id, name: users.displayName, avatarUrl: users.avatarUrl, avatarPath: users.avatarPath } })
    .from(teamJoinRequests)
    .innerJoin(users, eq(users.id, teamJoinRequests.userId))
    .where(eq(teamJoinRequests.teamId, teamId))
    .orderBy(asc(teamJoinRequests.createdAt), asc(teamJoinRequests.id));
  return rows.map((r) => ({ id: r.id, userId: r.user.id, name: r.user.name, avatarUrl: avatarOf(r.user), createdAt: r.createdAt.toISOString() }));
}

/** 申請加入戰隊；已經有申請時改成申請這一隊 */
export async function requestToJoin(userId: number, teamId: number) {
  await withNotes(async (tx, notes) => {
    const user = await lockUser(tx, userId);
    if (user.teamId !== null) throw conflict('已經有戰隊了，要換隊請先退出目前的戰隊');
    const [team] = await tx.select().from(teams).where(eq(teams.id, teamId));
    if (!team?.active) throw badRequest('找不到這支戰隊');
    if (!team.recruiting) throw badRequest('這支戰隊目前暫停招募');
    if (isFull(team, await memberCount(tx, team.id))) throw conflict('這支戰隊已經額滿');
    const [existing] = await tx.select().from(teamJoinRequests).where(eq(teamJoinRequests.userId, userId));
    if (existing?.teamId === teamId) return;
    await tx.delete(teamJoinRequests).where(eq(teamJoinRequests.userId, userId));
    await tx.insert(teamJoinRequests).values({ teamId, userId });
    if (team.captainUserId) notes.push(note(team.captainUserId, '有人申請加入戰隊', `${user.displayName} 想加入「${team.name}」，到戰隊頁審核。`));
  });
}

export async function cancelRequest(userId: number) {
  await db.delete(teamJoinRequests).where(eq(teamJoinRequests.userId, userId));
}

/** 管理員分配戰隊時，原本的申請就不需要了 */
export async function clearRequest(tx: Tx, userId: number) {
  await tx.delete(teamJoinRequests).where(eq(teamJoinRequests.userId, userId));
}

/** 選手自己建立戰隊並成為隊長；原本等待中的申請一併取消 */
export async function createOwnTeam(userId: number, name: string): Promise<number> {
  return db.transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (user.teamId !== null) throw conflict('已經有戰隊了，要建立新戰隊請先退出目前的戰隊');
    // 名稱有唯一限制，同時有人搶同一個名字時也只會有一人成功
    const [team] = await tx.insert(teams).values({ name, captainUserId: userId }).onConflictDoNothing().returning({ id: teams.id });
    if (!team) throw conflict('已有同名戰隊，請換一個名稱');
    await clearRequest(tx, userId);
    await moveToTeam(tx, userId, team.id);
    return team.id;
  });
}

/** 選手自己退出；隊長要先把隊長交出去，隊上只剩自己時可以直接退 */
export async function leaveTeam(userId: number) {
  await db.transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (user.teamId === null) throw badRequest('目前沒有戰隊');
    const [team] = await tx.select().from(teams).where(eq(teams.id, user.teamId)).for('update');
    if (team?.captainUserId === userId) {
      const [other] = await tx.select({ id: users.id }).from(users).where(and(eq(users.teamId, team.id), ne(users.id, userId))).limit(1);
      if (other) throw forbidden('請先把隊長交給其他隊員再退出');
      await tx.update(teams).set({ captainUserId: null }).where(eq(teams.id, team.id));
    }
    await moveToTeam(tx, userId, null);
  });
}

type TeamRow = typeof teams.$inferSelect;

/** 隊長或副隊長管理的戰隊，鎖住避免同時審核 */
export async function managedTeam(ex: Executor, userId: number): Promise<{ team: TeamRow; captain: boolean }> {
  const [row] = await ex
    .select({ team: teams, viceCaptain: users.viceCaptain })
    .from(users)
    .innerJoin(teams, eq(teams.id, users.teamId))
    .where(eq(users.id, userId));
  const captain = row?.team.captainUserId === userId;
  if (!row || (!captain && !row.viceCaptain)) throw forbidden('只有隊長或副隊長可以管理戰隊');
  return { team: row.team, captain };
}

async function lockManagedTeam(tx: Tx, userId: number) {
  const managed = await managedTeam(tx, userId);
  await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, managed.team.id)).for('update');
  return managed;
}

/** 只有隊長本人可以做的事：交出隊長、指定副隊長 */
async function captainTeamFor(tx: Tx, captainId: number) {
  const managed = await lockManagedTeam(tx, captainId);
  if (!managed.captain) throw forbidden('只有隊長可以這樣做');
  return managed.team;
}

/** 設定或取消副隊長；隊長與管理員共用，人數上限在這裡檢查 */
export async function setViceCaptain(tx: Tx, team: TeamRow, userId: number, on: boolean) {
  const user = await lockUser(tx, userId);
  if (user.teamId !== team.id) throw badRequest('副隊長必須是這支戰隊的成員');
  if (on && team.captainUserId === userId) throw badRequest('隊長不用再設為副隊長');
  if (user.viceCaptain === on) return false;
  if (on) {
    const [row] = await tx
      .select({ n: count() })
      .from(users)
      .where(and(eq(users.teamId, team.id), eq(users.viceCaptain, true)));
    if ((row?.n ?? 0) >= MAX_VICE_CAPTAINS) throw conflict(`每支戰隊最多 ${MAX_VICE_CAPTAINS} 位副隊長`);
  }
  await tx.update(users).set({ viceCaptain: on }).where(eq(users.id, userId));
  return true;
}

export async function captainSetViceCaptain(captainId: number, userId: number, on: boolean) {
  await withNotes(async (tx, notes) => {
    const team = await captainTeamFor(tx, captainId);
    const changed = await setViceCaptain(tx, team, userId, on);
    if (changed && on) notes.push(note(userId, '你成為副隊長了', `你現在是「${team.name}」的副隊長，可以審核入隊申請、管理隊員與編輯戰隊介紹。`));
  });
}

async function takeRequest(tx: Tx, teamId: number, requestId: number) {
  const [request] = await tx
    .select()
    .from(teamJoinRequests)
    .where(and(eq(teamJoinRequests.id, requestId), eq(teamJoinRequests.teamId, teamId)));
  if (!request) throw notFound('這筆申請已經處理過或被取消了');
  await tx.delete(teamJoinRequests).where(eq(teamJoinRequests.id, requestId));
  return request;
}

export async function approveRequest(managerId: number, requestId: number) {
  await withNotes(async (tx, notes) => {
    const { team } = await lockManagedTeam(tx, managerId);
    const request = await takeRequest(tx, team.id, requestId);
    const user = await lockUser(tx, request.userId);
    if (user.teamId !== null) throw conflict('這位選手已經加入其他戰隊');
    if (isFull(team, await memberCount(tx, team.id))) throw conflict(`戰隊已經額滿（上限 ${team.memberLimit} 人），請先調高人數上限`);
    await moveToTeam(tx, user.id, team.id);
    notes.push(note(user.id, '入隊申請通過', `你已加入「${team.name}」。`));
  });
}

export async function rejectRequest(managerId: number, requestId: number) {
  await withNotes(async (tx, notes) => {
    const { team } = await lockManagedTeam(tx, managerId);
    const request = await takeRequest(tx, team.id, requestId);
    notes.push(note(request.userId, '入隊申請未通過', `「${team.name}」沒有通過你的入隊申請，可以改申請其他戰隊。`));
  });
}

/** 隊長可以移出任何隊員；副隊長只能移出一般隊員 */
export async function removeMember(managerId: number, userId: number) {
  if (userId === managerId) throw badRequest('不能把自己移出，要離開請用「退出戰隊」');
  await withNotes(async (tx, notes) => {
    const { team, captain } = await lockManagedTeam(tx, managerId);
    const user = await lockUser(tx, userId);
    if (user.teamId !== team.id) throw notFound('這位選手不在你的戰隊');
    if (!captain && (team.captainUserId === userId || user.viceCaptain)) throw forbidden('副隊長只能移出一般隊員');
    await moveToTeam(tx, userId, null);
    notes.push(note(userId, '已離開戰隊', `隊長把你移出了「${team.name}」，可以再申請加入其他戰隊。`));
  });
}

export async function transferCaptain(captainId: number, userId: number) {
  if (userId === captainId) return;
  await withNotes(async (tx, notes) => {
    const team = await captainTeamFor(tx, captainId);
    const user = await lockUser(tx, userId);
    if (user.teamId !== team.id) throw badRequest('隊長必須是這支戰隊的成員');
    await tx.update(teams).set({ captainUserId: userId }).where(eq(teams.id, team.id));
    // 副隊長升任隊長後就不再佔副隊長名額
    await tx.update(users).set({ viceCaptain: false }).where(eq(users.id, userId));
    notes.push(note(userId, '你成為隊長了', `你現在是「${team.name}」的隊長，可以審核入隊申請、管理隊員與指定副隊長。`));
  });
}
