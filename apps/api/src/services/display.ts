import {
  isTeamFormat,
  lifeName,
  type DisplayCheckInEntry,
  type DisplayDecoration,
  type DisplayHallOfFame,
  type DisplayEvent,
  type DisplayPhase,
  type DisplayPlacing,
  type DisplayRankChange,
  type DisplayScore,
  type DisplayScreen,
  type DisplayScreenWithUrl,
  type DisplaySnapshot,
  type EventState,
  type EventSummary,
} from '@funplanet/shared';
import QRCode from 'qrcode';
import { and, asc, desc, eq, gt, inArray, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { displayScreens, entries, events, matches, scores, seasons, teams, users, venues } from '../db/schema.js';
import { notFound } from '../http.js';
import { randomToken, sha256 } from '../auth/crypto.js';
import { env } from '../env.js';
import { writeAudit } from './audit.js';
import { getEventSummary, listEvents } from './events.js';
import { getBoard } from './matches.js';
import { avatarOf } from './members.js';
import { wornCustomFrameIds } from './avatarFrames.js';
import { currentSeason } from './config.js';
import { wornRankingBars } from './rankingBars.js';
import { wornTeamFrameRanks } from './teamFrames.js';
import { equippedTitles, wornOf } from './titles.js';
import { recentHallOfFame } from './hallOfFame.js';
import { displayPlayerTotals } from './rankZero.js';
import { seasonResults } from './seasonResults.js';

type ScreenRow = typeof displayScreens.$inferSelect;

const DAY_MS = 24 * 60 * 60 * 1000;
/** 排行榜動畫只看前幾名 */
const TOP = 10;
/** 自動挑選時，開始時間在這段時間內、還在報到或進行中的賽事都算「現在」（跨午夜的賽事也照顧到） */
const ACTIVE_WINDOW_MS = 36 * 60 * 60 * 1000;

function phaseOf(state: EventState): DisplayPhase {
  if (state === 'running') return 'running';
  if (state === 'finished') return 'finished';
  return 'check_in';
}

/** 台北時間今天 00:00 起的一整天 */
export function taipeiToday(now = new Date()) {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(now);
  const from = new Date(`${date}T00:00:00+08:00`);
  return { from, to: new Date(from.getTime() + DAY_MS) };
}

export async function screenByToken(token: string): Promise<ScreenRow> {
  const [row] = await db.select().from(displayScreens).where(eq(displayScreens.tokenHash, sha256(token)));
  if (!row) throw notFound('此投屏網址已失效，請到後台重新產生');
  return row;
}

/** 記下電視最後一次連上的時間；一分鐘內不重複寫 */
export async function touchScreen(id: number) {
  await db
    .update(displayScreens)
    .set({ lastSeenAt: new Date() })
    .where(and(eq(displayScreens.id, id), or(isNull(displayScreens.lastSeenAt), lt(displayScreens.lastSeenAt, sql`now() - interval '1 minute'`))));
}

/**
 * 投屏要顯示的賽事：後台指定的那場；否則有進行中的賽事就只顯示進行中的（不輪播到報到中的賽事）；
 * 沒有進行中時是今天還在報到的賽事；都沒有時是今天最後結束的那場
 */
async function pickEvents(screen: ScreenRow, now: Date): Promise<EventSummary[]> {
  if (screen.pinnedEventId !== null) {
    try {
      return [await getEventSummary(screen.pinnedEventId)];
    } catch {
      return [];
    }
  }
  const today = taipeiToday(now);
  const list = await listEvents({ from: new Date(Math.min(today.from.getTime(), now.getTime() - ACTIVE_WINDOW_MS)), to: today.to });
  const isToday = (e: EventSummary) => new Date(e.startsAt) >= today.from;
  const active = list.filter((e) => (e.state === 'check_in' || e.state === 'running') || (e.state === 'registration' && isToday(e)));
  const running = active.filter((e) => e.state === 'running');
  if (running.length > 0) return running;
  if (active.length > 0) return active;
  const finished = list.filter((e) => e.state === 'finished' && isToday(e));
  return finished.length > 0 ? [finished[finished.length - 1]!] : [];
}

async function nextEvent(now: Date): Promise<EventSummary | null> {
  const [row] = await db
    .select({ id: events.id })
    .from(events)
    .where(and(gt(events.startsAt, now), notInArray(events.state, ['draft', 'cancelled', 'finished'])))
    .orderBy(asc(events.startsAt), asc(events.id))
    .limit(1);
  return row ? getEventSummary(row.id) : null;
}

async function eventPeople(eventId: number) {
  const rows = await db
    .select({ entry: entries, name: users.displayName, avatarUrl: users.avatarUrl, avatarPath: users.avatarPath, teamName: teams.name })
    .from(entries)
    .innerJoin(users, eq(entries.userId, users.id))
    .leftJoin(teams, eq(entries.teamId, teams.id))
    .where(and(eq(entries.eventId, eventId), eq(entries.status, 'confirmed')))
    .orderBy(asc(entries.id));
  return rows.map((r) => ({ ...r, name: lifeName(r.name, r.entry.life), avatar: avatarOf(r) }));
}

const NO_DECORATION: DisplayDecoration = { title: null, decorationTitle: null, titleFrameId: null, teamFrameRank: null, equippedFrameId: null, rankingBar: null };

/** 選手配戴中的裝飾；投屏的報到名單、名次與排行榜變化都套用，和前台對戰卡一致 */
async function decorationsOf(userIds: number[], seasonId: number | null): Promise<(userId: number) => DisplayDecoration> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return () => NO_DECORATION;
  const season = seasonId ?? (await currentSeason())?.id ?? null;
  const [titles, frames, customFrames, bars] = await Promise.all([
    equippedTitles(ids),
    season !== null ? wornTeamFrameRanks(ids, season) : Promise.resolve(new Map()),
    wornCustomFrameIds(ids),
    wornRankingBars(ids),
  ]);
  return (userId) => ({
    ...wornOf(titles, userId),
    teamFrameRank: frames.get(userId) ?? null,
    equippedFrameId: customFrames.get(userId) ?? null,
    rankingBar: bars.get(userId) ?? null,
  });
}

/** 本季排行榜前 10 名：這場賽事結算前後各算一次，比較名次變化 */
export async function rankChanges(eventId: number, seasonId: number, game: EventSummary['game']): Promise<DisplayRankChange[] | null> {
  const [season] = await db.select({ rankZeroUserId: seasons.rankZeroUserId }).from(seasons).where(eq(seasons.id, seasonId));
  if (!season) return null;
  const rankZeroUserId = game === 'beyblade' ? season.rankZeroUserId : null;
  const results = await seasonResults({ seasonId, game });
  const top = (list: ReturnType<typeof displayPlayerTotals>) =>
    new Map(list.filter((t) => t.rank >= 1 && t.rank <= TOP).map((t) => [t.userId, t] as const));
  const all = displayPlayerTotals(results, rankZeroUserId);
  const before = top(displayPlayerTotals(results.filter((r) => r.eventId !== eventId), rankZeroUserId));
  const after = top(all);
  const changed = [...new Set([...before.keys(), ...after.keys()])].some((id) => before.get(id)?.rank !== after.get(id)?.rank);
  if (!changed) return null;

  const pointsAfter = new Map(all.map((t) => [t.userId, t.points] as const));
  const ids = [...new Set([...after.keys(), ...before.keys()])];
  const people = await db
    .select({ id: users.id, name: users.displayName, avatarUrl: users.avatarUrl, avatarPath: users.avatarPath, teamName: teams.name })
    .from(users)
    .leftJoin(teams, eq(users.teamId, teams.id))
    .where(inArray(users.id, ids));
  const byId = new Map(people.map((p) => [p.id, p] as const));
  const decorated = await decorationsOf(ids, seasonId);
  return ids
    .map((userId) => {
      const person = byId.get(userId);
      const b = before.get(userId);
      const a = after.get(userId);
      return {
        userId,
        name: person?.name ?? '',
        teamName: person?.teamName ?? null,
        avatarUrl: person ? avatarOf(person) : null,
        ...decorated(userId),
        before: b?.rank ?? null,
        after: a?.rank ?? null,
        beforePoints: b?.points ?? 0,
        afterPoints: a?.points ?? pointsAfter.get(userId) ?? 0,
      };
    })
    .sort((x, y) => (x.after ?? Infinity) - (y.after ?? Infinity) || (x.before ?? Infinity) - (y.before ?? Infinity));
}

/** 投屏只需要最近幾分，用來偵測新的得分播特效 */
const RECENT_SCORES = 20;

async function recentScores(event: EventSummary): Promise<DisplayScore[]> {
  const eventId = event.id;
  const rows = await db
    .select({ score: scores, name: users.displayName, life: entries.life, avatarUrl: users.avatarUrl, avatarPath: users.avatarPath })
    .from(scores)
    .innerJoin(matches, eq(scores.matchId, matches.id))
    // 團體賽記的是實際得分的隊員
    .innerJoin(entries, eq(entries.id, sql`coalesce(${scores.memberEntryId}, ${scores.entryId})`))
    .innerJoin(users, eq(entries.userId, users.id))
    .where(eq(matches.eventId, eventId))
    .orderBy(desc(scores.id))
    .limit(RECENT_SCORES);
  if (rows.length === 0) return [];

  // 轉播字卡要顯示對手與比分：找出每場的兩方、對手名稱，以及整場的得分紀錄
  const matchIds = [...new Set(rows.map((r) => r.score.matchId))];
  const [sides, history] = await Promise.all([
    db.select({ id: matches.id, p1: matches.player1EntryId, p2: matches.player2EntryId }).from(matches).where(inArray(matches.id, matchIds)),
    db.select({ id: scores.id, matchId: scores.matchId, entryId: scores.entryId, points: scores.points }).from(scores).where(inArray(scores.matchId, matchIds)),
  ]);
  const sideOf = new Map(sides.map((m) => [m.id, m] as const));
  const sideIds = sides.flatMap((m) => [m.p1, m.p2]).filter((id): id is number => id !== null);
  const sideNames = sideIds.length
    ? await db
        .select({ id: entries.id, name: users.displayName, life: entries.life, teamName: teams.name })
        .from(entries)
        .innerJoin(users, eq(entries.userId, users.id))
        .leftJoin(teams, eq(entries.teamId, teams.id))
        .where(inArray(entries.id, sideIds))
    : [];
  // 只有團體賽的一方代表整隊、顯示隊名；個人賽的報名也記著選手所屬戰隊，那時仍顯示選手本人
  const teamPlay = isTeamFormat(event.format);
  const nameOf = new Map(sideNames.map((n) => [n.id, teamPlay && n.teamName ? n.teamName : lifeName(n.name, n.life)] as const));
  /** 某一方在這場、到某一分（含）為止的累計分數 */
  const totalUpTo = (matchId: number, entryId: number | null, scoreId: number) =>
    entryId === null ? 0 : history.filter((h) => h.matchId === matchId && h.entryId === entryId && h.id <= scoreId).reduce((sum, h) => sum + h.points, 0);

  return rows.map((r) => {
    const side = sideOf.get(r.score.matchId);
    const opponentId = side ? (side.p1 === r.score.entryId ? side.p2 : side.p1) : null;
    const after = totalUpTo(r.score.matchId, r.score.entryId, r.score.id);
    return {
      id: r.score.id,
      matchId: r.score.matchId,
      name: lifeName(r.name, r.life),
      avatarUrl: avatarOf(r),
      finish: r.score.finish,
      points: r.score.points,
      opponentName: opponentId === null ? null : (nameOf.get(opponentId) ?? null),
      scoreBefore: after - r.score.points,
      scoreAfter: after,
      opponentScore: totalUpTo(r.score.matchId, opponentId, r.score.id),
      createdAt: r.score.createdAt.toISOString(),
    };
  });
}

async function displayEvent(event: EventSummary): Promise<DisplayEvent> {
  const phase = phaseOf(event.state);
  const people = await eventPeople(event.id);
  const decorated = await decorationsOf(people.map((p) => p.entry.userId), event.seasonId);
  const checkInEntries: DisplayCheckInEntry[] = people.map((p) => ({
    ...decorated(p.entry.userId),
    entryId: p.entry.id,
    name: p.name,
    teamName: p.teamName,
    avatarUrl: p.avatar,
    checkedIn: p.entry.checkedInAt !== null,
    checkedInAt: p.entry.checkedInAt?.toISOString() ?? null,
  }));
  const placings: DisplayPlacing[] =
    phase === 'finished'
      ? people
          .filter((p) => p.entry.finalRank !== null)
          .sort((a, b) => a.entry.finalRank! - b.entry.finalRank!)
          .map((p) => ({ ...decorated(p.entry.userId), rank: p.entry.finalRank!, name: p.name, teamName: p.teamName, avatarUrl: p.avatar }))
      : [];
  const [board, changes, latest] = await Promise.all([
    phase === 'check_in' ? Promise.resolve(null) : getBoard(event.id),
    phase === 'finished' && event.seasonId !== null ? rankChanges(event.id, event.seasonId, event.game) : Promise.resolve(null),
    phase === 'running' ? recentScores(event) : Promise.resolve([]),
  ]);
  return {
    event,
    phase,
    checkIn: { checkedIn: checkInEntries.filter((e) => e.checkedIn).length, total: checkInEntries.length, entries: checkInEntries },
    board,
    scores: latest,
    placings,
    rankChanges: changes,
  };
}

/** 名人堂輪播：最近這麼多天內入選、已公開的項目，最多幾筆 */
const HALL_OF_FAME_DAYS = 30;
const HALL_OF_FAME_LIMIT = 3;

/** 近期名人堂，選手套用配戴中的裝飾 */
async function displayHallOfFame(now: Date): Promise<DisplayHallOfFame[]> {
  const since = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date(now.getTime() - HALL_OF_FAME_DAYS * DAY_MS));
  const entries = await recentHallOfFame(since, HALL_OF_FAME_LIMIT);
  const userIds = entries.flatMap((e) => e.placings.flatMap((p) => p.people.map((person) => person.userId))).filter((id): id is number => id !== null);
  const decorated = await decorationsOf(userIds, null);
  return entries.map((entry) => ({
    ...entry,
    placings: entry.placings.map((placing) => ({
      ...placing,
      // 不是會員（或帳號已刪除）的選手沒有裝飾
      people: placing.people.map((person) => ({ ...person, ...(person.userId !== null ? decorated(person.userId) : NO_DECORATION) })),
    })),
  }));
}

export async function displaySnapshot(screen: ScreenRow, now = new Date()): Promise<DisplaySnapshot> {
  const [picked, [venue], hallOfFame] = await Promise.all([
    pickEvents(screen, now),
    db.select({ name: venues.name }).from(venues).orderBy(asc(venues.sort), asc(venues.id)).limit(1),
    displayHallOfFame(now),
  ]);
  const [list, next] = await Promise.all([Promise.all(picked.map(displayEvent)), picked.length ? Promise.resolve(null) : nextEvent(now)]);
  return {
    screenName: screen.name,
    venueName: venue?.name ?? '',
    pinned: screen.pinnedEventId !== null,
    events: list,
    next,
    now: now.toISOString(),
    hallOfFame,
  };
}

/* ---------- 後台 ---------- */

export async function listScreens(): Promise<DisplayScreen[]> {
  const rows = await db
    .select({ screen: displayScreens, eventName: events.name })
    .from(displayScreens)
    .leftJoin(events, eq(displayScreens.pinnedEventId, events.id))
    .orderBy(asc(displayScreens.id));
  return rows.map(({ screen, eventName }) => toScreen(screen, eventName));
}

export async function getScreen(id: number): Promise<DisplayScreen> {
  const [row] = await db
    .select({ screen: displayScreens, eventName: events.name })
    .from(displayScreens)
    .leftJoin(events, eq(displayScreens.pinnedEventId, events.id))
    .where(eq(displayScreens.id, id));
  if (!row) throw notFound('找不到這個投屏螢幕');
  return toScreen(row.screen, row.eventName);
}

function toScreen(screen: ScreenRow, eventName: string | null): DisplayScreen {
  return {
    id: screen.id,
    name: screen.name,
    pinnedEventId: screen.pinnedEventId,
    pinnedEventName: eventName,
    createdAt: screen.createdAt.toISOString(),
    lastSeenAt: screen.lastSeenAt?.toISOString() ?? null,
  };
}

/** 可以指定給投屏的賽事：還沒結束、也沒取消的（已經指定、後來結束的那場由後台另外帶出） */
export async function pinnableEvents(now = new Date()): Promise<EventSummary[]> {
  const list = await listEvents({ from: new Date(now.getTime() - 7 * DAY_MS) });
  return list.filter((e) => e.state !== 'cancelled' && e.state !== 'finished');
}

async function withUrl(screen: DisplayScreen, token: string): Promise<DisplayScreenWithUrl> {
  const url = `${env.publicUrl}/display/${token}`;
  const qrSvg = await QRCode.toString(url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
  return { ...screen, url, qrSvg };
}

export async function createScreen(staffId: number, name: string): Promise<DisplayScreenWithUrl> {
  const token = randomToken(24);
  const id = await db.transaction(async (tx) => {
    const [row] = await tx.insert(displayScreens).values({ name, tokenHash: sha256(token) }).returning();
    await writeAudit(tx, { staffId, action: 'event.display.create', entityType: 'display', entityId: String(row!.id), summary: `新增投屏螢幕「${name}」` });
    return row!.id;
  });
  return withUrl(await getScreen(id), token);
}

export async function updateScreen(staffId: number, id: number, patch: { name?: string; pinnedEventId?: number | null }): Promise<DisplayScreen> {
  const before = await getScreen(id);
  if (patch.pinnedEventId != null) await getEventSummary(patch.pinnedEventId);
  await db.transaction(async (tx) => {
    await tx.update(displayScreens).set(patch).where(eq(displayScreens.id, id));
    const parts: string[] = [];
    if (patch.name !== undefined && patch.name !== before.name) parts.push(`改名為「${patch.name}」`);
    if (patch.pinnedEventId !== undefined && patch.pinnedEventId !== before.pinnedEventId) {
      parts.push(patch.pinnedEventId === null ? '改為自動挑選賽事' : `固定顯示賽事 #${patch.pinnedEventId}`);
    }
    if (parts.length > 0) {
      await writeAudit(tx, { staffId, action: 'event.display.update', entityType: 'display', entityId: String(id), summary: `投屏螢幕「${before.name}」${parts.join('、')}`, payload: patch });
    }
  });
  return getScreen(id);
}

/** 重新產生網址：舊網址立刻失效，開著舊網址的電視會看到失效訊息 */
export async function rotateScreen(staffId: number, id: number): Promise<DisplayScreenWithUrl> {
  const before = await getScreen(id);
  const token = randomToken(24);
  await db.transaction(async (tx) => {
    await tx.update(displayScreens).set({ tokenHash: sha256(token), lastSeenAt: null }).where(eq(displayScreens.id, id));
    await writeAudit(tx, { staffId, action: 'event.display.rotate', entityType: 'display', entityId: String(id), summary: `重新產生投屏螢幕「${before.name}」的網址` });
  });
  return withUrl(await getScreen(id), token);
}

export async function deleteScreen(staffId: number, id: number): Promise<void> {
  const before = await getScreen(id);
  await db.transaction(async (tx) => {
    await tx.delete(displayScreens).where(eq(displayScreens.id, id));
    await writeAudit(tx, { staffId, action: 'event.display.delete', entityType: 'display', entityId: String(id), summary: `刪除投屏螢幕「${before.name}」` });
  });
}
