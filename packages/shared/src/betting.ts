import type { DashboardPeriod } from './index.js';

/* 下注（單場勝方、前三名）：與莊家（館方）對賭，猜錯的點數歸莊家，猜中由莊家賠付 */

export const BET_STATUSES = ['open', 'won', 'lost', 'refunded'] as const;
export type BetStatus = (typeof BET_STATUSES)[number];

export const BET_STATUS_LABELS: Record<BetStatus, string> = {
  open: '等待結算',
  won: '猜中',
  lost: '未猜中',
  refunded: '已退點',
};

/* ---------- 單場勝方 ---------- */

/** 選手過去的戰績 */
export interface WinRecord {
  won: number;
  played: number;
  /** 進過幾次前三名；同一場賽事用多條命參賽只算一次 */
  podiums: number;
}

/** 單場賠率的上下限。賠率的單位是百分之一倍，含本金：143 就是 1.43 倍 */
export const MATCH_ODDS_MIN = 110;
export const MATCH_ODDS_MAX = 1000;

/** 每人先加 5 勝 5 敗，場次少的人勝率才不會忽高忽低；沒有戰績的人就是 50% */
const PRIOR = 5;

/**
 * 每次前三名多算幾勝。2026 年 12 月用正式環境 4,756 場歷史對戰回測：加 1 勝時準確率和不加差不多，加越多越不準
 *（偏袒參賽場數多的人），調高前請先重新回測。
 */
const PODIUM_WINS = 1;

const weightedWins = (r: WinRecord) => r.won + r.podiums * PODIUM_WINS + PRIOR;
const weightedLosses = (r: WinRecord) => r.played - r.won + PRIOR;

/**
 * 押 player 打贏 opponent 的賠率，單位是百分之一倍。
 * 用兩人加權後的勝率估計這場的勝率 p = a(1−b) ÷ (a(1−b) + b(1−a))，賠率是 1 ÷ p；全程用整數比，不會有浮點誤差。
 */
export function matchOdds(player: WinRecord, opponent: WinRecord): number {
  const against = weightedWins(opponent) * weightedLosses(player);
  const forIt = weightedWins(player) * weightedLosses(opponent);
  return Math.min(MATCH_ODDS_MAX, Math.max(MATCH_ODDS_MIN, 100 + Math.floor((100 * against) / forIt)));
}

/** 單場猜中拿回的點數（含本金），不足 1 點捨去 */
export function betPayout(amount: number, odds: number): number {
  return Math.floor((amount * odds) / 100);
}

/* ---------- 猜前三名 ---------- */

/** 每人在一場賽事最多押幾位會進前三名。每場至少分出前 4 名（rankedPlaces），所以前三名固定 3 位 */
export const PODIUM_PICKS = 3;

/** 前三名的最低賠率（含本金）；浮動賠率高於它時才用浮動賠率，不足的由莊家補 */
export const PODIUM_MIN_ODDS = 2;

/** 猜中拿回本金，再分沒猜中的點數：進前三名且有人押的選手各分一等份，同一位選手的份依下注比例分。合計不到最低賠率時補到最低賠率 */
function podiumPayout(amount: number, side: number, losing: number, shares: number): number {
  return Math.max(amount * PODIUM_MIN_ODDS, amount + Math.floor((amount * losing) / (side * shares)));
}

/**
 * 押中時每 1 點拿回幾點的範圍（含本金）；還沒有人押這位選手時是 null。
 * 實際值要看另外幾位是誰：最熱門的人一起進前三名時最低，最冷門的人進時最高。
 */
export function podiumOdds(side: number, others: readonly number[]): { min: number; max: number } | null {
  if (side <= 0) return null;
  const sorted = [...others].sort((a, b) => a - b);
  const total = sorted.reduce((sum, n) => sum + n, 0);
  const seats = Math.min(2, sorted.length);
  const odds = (placed: number[]) => {
    const backed = placed.filter((n) => n > 0);
    return Math.max(PODIUM_MIN_ODDS, 1 + (total - backed.reduce((sum, n) => sum + n, 0)) / (side * (backed.length + 1)));
  };
  return { min: odds(sorted.slice(sorted.length - seats)), max: odds(sorted.slice(0, seats)) };
}

/** 猜中由莊家依賠率賠付，沒猜中的點數歸莊家 */
export function settlePodium<T extends { pickUserId: number; amount: number }>(
  bets: readonly T[],
  placed: ReadonlySet<number>,
): { bet: T; status: 'won' | 'lost'; payout: number }[] {
  const sides = new Map<number, number>();
  let losing = 0;
  for (const b of bets) {
    if (placed.has(b.pickUserId)) sides.set(b.pickUserId, (sides.get(b.pickUserId) ?? 0) + b.amount);
    else losing += b.amount;
  }
  return bets.map((bet) => {
    const side = sides.get(bet.pickUserId);
    return side === undefined ? { bet, status: 'lost', payout: 0 } : { bet, status: 'won', payout: podiumPayout(bet.amount, side, losing, sides.size) };
  });
}

export interface PodiumPlayer {
  userId: number;
  name: string;
  /** 目前押這位進前三名的總點數 */
  pool: number;
}

export interface MyPodiumBet {
  id: number;
  userId: number;
  name: string;
  amount: number;
  status: BetStatus;
  payout: number;
}

export interface PodiumMarket {
  /** 報到開始後開放，裁判接手第一場後截止 */
  open: boolean;
  players: PodiumPlayer[];
  mine: MyPodiumBet[];
}

export interface BetLimits {
  betMatchLimit: number;
  betDailyLimit: number;
}

export interface BetSide {
  entryId: number;
  name: string;
  /** 目前押這一方的總點數 */
  pool: number;
  /** 現在下注的賠率，依雙方歷史勝率與前三名次數計算，單位是百分之一倍 */
  odds: number;
  /** 算賠率用的戰績：這場賽事之前、已結束的戰鬥陀螺個人賽 */
  record: WinRecord;
}

export interface MyBet {
  id: number;
  entryId: number;
  amount: number;
  /** 下注時鎖定的賠率，單位是百分之一倍；改版前就結算的是 null */
  odds: number | null;
  status: BetStatus;
  payout: number;
}

export interface BetMarket {
  matchId: number;
  /** 還能下注；裁判接手後就截止 */
  open: boolean;
  /** 自己或自家小孩的場次，不能下注 */
  own: boolean;
  player1: BetSide;
  player2: BetSide;
  /** 場次已判定的勝方；賽事完賽前仍可能更正 */
  winnerEntryId: number | null;
  mine: MyBet | null;
}

export interface EventBets {
  markets: BetMarket[];
  /** 猜前三名；還沒開放時是 null */
  podium: PodiumMarket | null;
  limits: BetLimits;
  /** 以下在沒登入時是 null */
  viewer: {
    /** 商城點數 */
    balance: number;
    /** 獎勵點數；下注時先扣 */
    bonusBalance: number;
    usedToday: number;
    /** 第一次下注要先聲明已滿 18 歲 */
    needsAdult: boolean;
    /** 不能下注的原因；可以下注時是 null */
    blocked: string | null;
  } | null;
}

export interface StaffBet {
  id: number;
  kind: 'match' | 'podium';
  matchId: number | null;
  userId: number;
  memberNo: string;
  userName: string;
  /** 猜前三名時兩位選手都是 null */
  player1: string | null;
  player2: string | null;
  pick: string;
  amount: number;
  /** 單場下注鎖定的賠率，單位是百分之一倍；猜前三名是 null */
  odds: number | null;
  status: BetStatus;
  payout: number;
  createdAt: string;
}

export interface StaffEventBets {
  enabled: boolean;
  /** 這場的遊戲與賽制能不能下注 */
  supported: boolean;
  bets: StaffBet[];
}

/** 後台的下注統計；期間依下注時間計算，點數都不含已退點的下注（refunded 除外） */
export interface BettingSummary {
  period: DashboardPeriod;
  seasonName: string | null;
  from: string;
  to: string;
  count: number;
  bettors: number;
  staked: number;
  /** 猜中派彩，含本金 */
  payout: number;
  /** 猜中派彩扣掉本金 */
  profit: number;
  /** 等待結算的點數 */
  open: number;
  refunded: number;
  /** net：獲得點數減去已結算的下注；依 net 由高到低 */
  members: { id: number; name: string; memberNo: string; staked: number; payout: number; net: number; won: number; settled: number }[];
  /** 依開賽時間由新到舊 */
  events: { id: number; name: string; startsAt: string; bettors: number; staked: number; payout: number; open: number }[];
}
