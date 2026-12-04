/* ---------- 館主挑戰：選手到櫃台挑戰館主或魔王，工作人員登記勝負，勝場達門檻自動發獎 ---------- */

import type { BoardRanking, DecorationKind, EarnedTitleRef, StaffRole, TitleTier } from './index.js';

export const CHALLENGE_ROLES = ['gym', 'boss'] as const;
export type ChallengeRole = (typeof CHALLENGE_ROLES)[number];

export const CHALLENGE_ROLE_LABELS: Record<ChallengeRole, string> = {
  gym: '館主',
  boss: '魔王',
};

/** 里程碑的獎勵：點數、裝飾、實體兌換券、成就稱號可以同時給，至少一項 */
export interface ChallengeReward {
  points: number;
  /** 成就稱號的名稱；達標時取得「館主」類成就稱號，可以到稱號頁配戴 */
  titleName: string | null;
  /** 裝飾目前的名稱與圖片；裝飾已停用時仍保留名稱，圖片為 null */
  decoration: { kind: DecorationKind; id: string; name: string; staticUrl: string | null } | null;
  /** 實體獎勵：發一張不用點數的兌換券 */
  product: { id: number; name: string } | null;
}

export interface ChallengeMilestone extends ChallengeReward {
  id: number;
  /** 累計勝場達到這個數字時發獎 */
  wins: number;
  /** 已經拿到這個獎勵的人數 */
  holders: number;
}

export interface ChallengeSummary {
  id: number;
  role: ChallengeRole;
  name: string;
  description: string;
  imageUrl: string | null;
  startsAt: string | null;
  endsAt: string | null;
  /** 挑戰一次的報名費（元），現場收；0 表示免費 */
  entryFee: number;
  /** 只含啟用中的里程碑，依勝場由少到多 */
  milestones: ChallengeMilestone[];
  /** 挑戰過的人數 */
  challengers: number;
  /** 館主被打倒的次數（所有人的勝場加總） */
  defeats: number;
}

export interface ChallengeProgress {
  wins: number;
  losses: number;
  /** 在挑戰榜的名次；還沒挑戰過是 null */
  rank: number | null;
  /** 已經領過的里程碑 */
  claimedMilestoneIds: number[];
}

/** 挑戰列表的每一張卡；沒登入時 progress 是 null */
export interface ChallengeCard extends ChallengeSummary {
  progress: ChallengeProgress | null;
}

export interface ChallengeLadderRow extends BoardRanking {
  /** points 是勝場；tries 是挑戰次數（含敗場） */
  tries: number;
  /** 已達到的最高里程碑勝場；還沒達到任何里程碑是 0 */
  reached: number;
}

export interface ChallengeLadder {
  challenge: ChallengeSummary;
  rows: ChallengeLadderRow[];
}

/** 一筆挑戰紀錄；達標那筆會列出拿到的獎勵 */
export interface ChallengeAttemptView {
  id: number;
  won: boolean;
  /** 勝場時是第幾勝；敗場是 null */
  nth: number | null;
  createdAt: string;
  rewards: ChallengeRewardLine[];
}

/** 已發出的一個里程碑獎勵，一句話描述 */
export interface ChallengeRewardLine {
  milestoneId: number;
  wins: number;
  label: string;
}

export interface ChallengeLog {
  challenge: ChallengeSummary;
  progress: ChallengeProgress;
  attempts: ChallengeAttemptView[];
}

/** 選手簡介頁的館主挑戰區塊：只列出挑戰過、而且挑戰設為顯示在選手頁的 */
export interface PlayerChallenge {
  challengeId: number;
  role: ChallengeRole;
  name: string;
  imageUrl: string | null;
  wins: number;
  losses: number;
  rank: number | null;
  /** 最後一個里程碑的勝場，畫進度條用；沒有里程碑時是 0 */
  goal: number;
}

/* ---------- 工作台 ---------- */

export interface StaffChallengeMilestone extends ChallengeMilestone {
  disabled: boolean;
}

/** 被指定負責這個挑戰的工作人員帳號（館主本人） */
export interface ChallengeKeeper {
  staffId: number;
  displayName: string;
  role: StaffRole;
}

/** 館主只能刪除自己登記、而且在這段時間內的紀錄；更早的要找工作人員處理 */
export const KEEPER_UNDO_MINUTES = 30;

export interface StaffChallenge extends Omit<ChallengeSummary, 'milestones'> {
  active: boolean;
  keepers: ChallengeKeeper[];
  showOnPlayer: boolean;
  /** 含停用的里程碑 */
  milestones: StaffChallengeMilestone[];
  createdAt: string;
}

export interface ChallengeInput {
  role: ChallengeRole;
  name: string;
  description: string;
  startsAt: string | null;
  endsAt: string | null;
  active: boolean;
  showOnPlayer: boolean;
  /** 0 表示免費 */
  entryFee: number;
}

/** 報名費上限（元） */
export const CHALLENGE_FEE_MAX = 100000;

/** 成就稱號名稱的長度上限 */
export const CHALLENGE_TITLE_MAX = 12;

export interface ChallengeMilestoneInput {
  wins: number;
  points: number;
  /** 空字串或 null 表示不發稱號；已經有人領過的里程碑也能加上或改名，但不能拿掉 */
  titleName: string | null;
  decoration: { kind: DecorationKind; id: string } | null;
  productId: number | null;
}

export interface StaffChallengeAttempt {
  id: number;
  challengeId: number;
  challengeName: string;
  userId: number;
  memberNo: string;
  userName: string;
  won: boolean;
  note: string;
  staffId: number;
  staffName: string;
  createdAt: string;
  rewards: ChallengeRewardLine[];
}

/** 工作台查某位選手在某個挑戰的狀況 */
export interface StaffChallengePlayer {
  user: { id: number; memberNo: string; displayName: string; teamName: string | null };
  progress: ChallengeProgress;
  /** 如果下一場登記勝場，會發出的獎勵 */
  nextWinRewards: ChallengeRewardLine[];
  attempts: StaffChallengeAttempt[];
}

export interface ChallengeRecordResult {
  attempt: StaffChallengeAttempt;
  progress: ChallengeProgress;
}

/** 一句話描述一個里程碑的獎勵，例如「成就稱號「館主剋星」、100 點、頭像框「館主認證」、兌換券「限定陀螺」」 */
export function describeChallengeReward(r: ChallengeReward, kindLabels: Record<DecorationKind, string>): string {
  return [
    ...(r.titleName ? [`成就稱號「${r.titleName}」`] : []),
    ...(r.points > 0 ? [`${r.points} 點`] : []),
    ...(r.decoration ? [`${kindLabels[r.decoration.kind]}「${r.decoration.name}」`] : []),
    ...(r.product ? [`兌換券「${r.product.name}」`] : []),
  ].join('、');
}

/** 館主挑戰稱號的 id 跟著里程碑走 */
export function challengeTitleId(milestoneId: number): string {
  return `challenge-${milestoneId}`;
}

/** 館主稱號一律是四級稀有度 */
export const CHALLENGE_TITLE_TIER: TitleTier = 4;

/** 里程碑附帶的成就稱號，和選手實際取得、配戴的稱號長得一樣；沒有稱號時回傳 null */
export function challengeTitleRef(m: { id: number; titleName: string | null }): EarnedTitleRef | null {
  return m.titleName ? { id: challengeTitleId(m.id), name: m.titleName, category: 'challenge', tier: CHALLENGE_TITLE_TIER } : null;
}
