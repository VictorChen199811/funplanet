import type { DashboardPeriod } from './index.js';

/* 下注（單場勝方、前三名）：獎池制浮動賠率，館方不抽成 */

export const BET_STATUSES = ['open', 'won', 'lost', 'refunded'] as const;
export type BetStatus = (typeof BET_STATUSES)[number];

export const BET_STATUS_LABELS: Record<BetStatus, string> = {
  open: '等待結算',
  won: '猜中',
  lost: '未猜中',
  refunded: '已退點',
};

/** 猜中時每押 1 點拿回幾點（含本金）；這一方還沒有人押時是 null */
export function betOdds(total: number, side: number): number | null {
  return side > 0 ? total / side : null;
}

/** 猜中拿回的點數（含本金），不足 1 點捨去，所以派出的點數不會超過獎池 */
export function betPayout(amount: number, total: number, side: number): number {
  return Math.floor((amount * total) / side);
}

/** 只有一方有人押就沒有輸贏可分，全部退回 */
export function settleBets<T extends { entryId: number; amount: number }>(bets: readonly T[], winnerEntryId: number): { bet: T; status: Exclude<BetStatus, 'open'>; payout: number }[] {
  const total = bets.reduce((sum, b) => sum + b.amount, 0);
  const side = bets.reduce((sum, b) => sum + (b.entryId === winnerEntryId ? b.amount : 0), 0);
  if (side === 0 || side === total) return bets.map((bet) => ({ bet, status: 'refunded', payout: bet.amount }));
  return bets.map((bet) =>
    bet.entryId === winnerEntryId ? { bet, status: 'won', payout: betPayout(bet.amount, total, side) } : { bet, status: 'lost', payout: 0 },
  );
}

/* ---------- 猜前三名 ---------- */

/** 每人在一場賽事最多押幾位會進前三名。每場至少分出前 4 名（rankedPlaces），所以前三名固定 3 位 */
export const PODIUM_PICKS = 3;

/** 猜中拿回本金，再分沒猜中的點數：進前三名且有人押的選手各分一等份，同一位選手的份依下注比例分 */
function podiumPayout(amount: number, side: number, losing: number, shares: number): number {
  return amount + Math.floor((amount * losing) / (side * shares));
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
    return 1 + (total - backed.reduce((sum, n) => sum + n, 0)) / (side * (backed.length + 1));
  };
  return { min: odds(sorted.slice(sorted.length - seats)), max: odds(sorted.slice(0, seats)) };
}

/** 全部猜中或全部沒猜中就沒有輸贏可分，全部退回 */
export function settlePodium<T extends { pickUserId: number; amount: number }>(
  bets: readonly T[],
  placed: ReadonlySet<number>,
): { bet: T; status: Exclude<BetStatus, 'open'>; payout: number }[] {
  const sides = new Map<number, number>();
  let losing = 0;
  for (const b of bets) {
    if (placed.has(b.pickUserId)) sides.set(b.pickUserId, (sides.get(b.pickUserId) ?? 0) + b.amount);
    else losing += b.amount;
  }
  if (sides.size === 0 || losing === 0) return bets.map((bet) => ({ bet, status: 'refunded', payout: bet.amount }));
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
}

export interface MyBet {
  id: number;
  entryId: number;
  amount: number;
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
    balance: number;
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
