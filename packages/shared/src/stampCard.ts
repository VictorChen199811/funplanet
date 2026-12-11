/* ---------- 簽到表：當天到店有消費紀錄就蓋一格，每月累計天數達門檻可以自己領獎 ---------- */

import type { DecorationKind } from './index.js';

/** 會蓋章的消費行為；都沿用工作人員原本就會登記的紀錄，不另外簽到 */
export const STAMP_ACTIVITIES = ['event', 'ichiban', 'claw', 'challenge'] as const;
export type StampActivity = (typeof STAMP_ACTIVITIES)[number];

export const STAMP_ACTIVITY_LABELS: Record<StampActivity, string> = {
  event: '比賽',
  ichiban: '一番賞',
  claw: '夾娃娃機',
  challenge: '館主挑戰',
};

/** 月份過後還能補領上個月獎勵的天數（台北時間，從次月 1 日起算） */
export const STAMP_CLAIM_GRACE_DAYS = 7;

/** 門檻天數上限：一個月最多 31 天 */
export const STAMP_DAYS_MAX = 31;

/** 一個門檻的獎勵：點數、裝飾、實體兌換券可以同時給，至少一項 */
export interface StampReward {
  points: number;
  /** 裝飾目前的名稱與圖片；裝飾已停用時仍保留名稱，圖片為 null */
  decoration: { kind: DecorationKind; id: string; name: string; staticUrl: string | null } | null;
  /** 實體獎勵：發一張不用點數的兌換券 */
  product: { id: number; name: string } | null;
}

export interface StampTier extends StampReward {
  id: number;
  /** 當月累計簽到天數達到這個數字就能領 */
  days: number;
}

/** 選手端的一個門檻 */
export interface StampTierView extends StampTier {
  claimed: boolean;
  /** 已達標、還沒領、而且這個月還在可領期間 */
  claimable: boolean;
}

/** 有蓋章的一天 */
export interface StampDay {
  /** 台北時間 YYYY-MM-DD */
  date: string;
  activities: StampActivity[];
}

export interface StampCard {
  /** 台北時間 YYYY-MM */
  month: string;
  /** 台北時間今天 YYYY-MM-DD */
  today: string;
  /** 這個月是不是本月 */
  current: boolean;
  /** 有蓋章的日子，由早到晚 */
  days: StampDay[];
  /** 當月累計簽到天數 */
  count: number;
  /** 依門檻由少到多 */
  tiers: StampTierView[];
  /** 這個月的獎勵領到什麼時候（不含）；已經過期或不是可領的月份是 null */
  claimUntil: string | null;
  /** 上個月還有幾個達標沒領、而且還在補領期間的獎勵；看的不是本月時是 0 */
  previousUnclaimed: number;
  /** 簽到表開始的日期（台北時間 YYYY-MM-DD），之前的消費不算簽到；null 代表不限 */
  startsOn: string | null;
  /** 今天是否已經開始（startsOn 是 null 或已經到了） */
  started: boolean;
}

export interface StampClaimResult {
  card: StampCard;
  /** 這次領到的東西，一句話 */
  label: string;
  points: number;
  decoration: boolean;
  voucher: boolean;
}

/* ---------- 工作台 ---------- */

export interface StaffStampTier extends StampTier {
  disabled: boolean;
  /** 歷來領過這個獎勵的人次 */
  holders: number;
  /** 本月累計天數已經達標的人數 */
  reached: number;
  /** 本月已經領取的人數 */
  claimed: number;
}

export interface StaffStampCard {
  /** 統計的月份，台北時間 YYYY-MM */
  month: string;
  /** 本月至少簽到一天的人數 */
  participants: number;
  /** 本月蓋出的格數（所有人的簽到天數加總） */
  stamps: number;
  /** 含停用的門檻，依天數由少到多 */
  tiers: StaffStampTier[];
  /** 簽到表開始的日期（台北時間 YYYY-MM-DD）；null 代表不限 */
  startsOn: string | null;
  /** 今天是否已經開始 */
  started: boolean;
}

export interface StampTierInput {
  days: number;
  points: number;
  decoration: { kind: DecorationKind; id: string } | null;
  productId: number | null;
}

/** 一句話描述一個門檻的獎勵，例如「100 點、頭像框「全勤」、兌換券「限定陀螺」」 */
export function describeStampReward(r: StampReward, kindLabels: Record<DecorationKind, string>): string {
  return [
    ...(r.points > 0 ? [`${r.points} 點`] : []),
    ...(r.decoration ? [`${kindLabels[r.decoration.kind]}「${r.decoration.name}」`] : []),
    ...(r.product ? [`兌換券「${r.product.name}」`] : []),
  ].join('、');
}
