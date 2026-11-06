import { FINISH_POINTS, type FinishType, type StaffRole } from '@funplanet/shared';

export interface ScoreEntry {
  entryId: number;
  finish: FinishType;
}

export function tallyScores(scores: readonly ScoreEntry[], player1: number | null, player2: number | null) {
  let score1 = 0;
  let score2 = 0;
  for (const s of scores) {
    const pts = FINISH_POINTS[s.finish];
    if (s.entryId === player1) score1 += pts;
    else if (s.entryId === player2) score2 += pts;
  }
  return { score1, score2 };
}

/** 有一方達到勝利分數、且雙方不平手時，才能確認勝方 */
export function decidedWinner(
  score1: number,
  score2: number,
  pointsToWin: number,
  player1: number | null,
  player2: number | null,
): number | null {
  if (player1 === null || player2 === null) return null;
  if (score1 === score2) return null;
  if (Math.max(score1, score2) < pointsToWin) return null;
  return score1 > score2 ? player1 : player2;
}

/** 超過這段時間沒有動作，其他裁判可以接手 */
export const REFEREE_LOCK_STALE_MS = 15 * 60 * 1000;

export interface LockState {
  lockedBy: number | null;
  lockedAt: Date | null;
}

export type LockDecision = 'granted' | 'already_yours' | 'held_by_other';

export function decideLock(lock: LockState, staffId: number, role: StaffRole, now: Date): LockDecision {
  if (lock.lockedBy === staffId) return 'already_yours';
  if (lock.lockedBy === null || lock.lockedAt === null) return 'granted';
  if (role === 'admin') return 'granted';
  if (now.getTime() - lock.lockedAt.getTime() > REFEREE_LOCK_STALE_MS) return 'granted';
  return 'held_by_other';
}

export interface CorrectionContext {
  matchDone: boolean;
  /** 這場的結果已經被後續場次用掉（後續場次已有判分或完賽） */
  downstreamStarted: boolean;
  /** 同一輪所有場次都已完賽 */
  roundComplete: boolean;
  judgedBySelf: boolean;
  role: StaffRole;
}

/**
 * 完賽後的修正：後續場次開打就不能改；
 * 裁判只能修正自己判的場次，且該輪全部完賽後要交給管理員。
 */
export function canCorrectMatch(ctx: CorrectionContext): boolean {
  if (!ctx.matchDone || ctx.downstreamStarted) return false;
  if (ctx.role === 'admin') return true;
  return ctx.judgedBySelf && !ctx.roundComplete;
}
