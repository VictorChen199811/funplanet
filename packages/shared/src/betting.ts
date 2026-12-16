/* 單場下注：獎池制浮動賠率，館方不抽成 */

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
  matchId: number | null;
  userId: number;
  memberNo: string;
  userName: string;
  player1: string;
  player2: string;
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
