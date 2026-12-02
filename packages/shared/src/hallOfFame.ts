/** 名人堂：大賽冠軍、賽季積分王等紀念照片，分個人與戰隊（積分戰隊）兩類 */

export const HALL_OF_FAME_CATEGORIES = ['individual', 'team'] as const;
export type HallOfFameCategory = (typeof HALL_OF_FAME_CATEGORIES)[number];

export const HALL_OF_FAME_CATEGORY_LABELS: Record<HallOfFameCategory, string> = {
  individual: '個人',
  team: '戰隊',
};

/** 收錄原因；只用來顯示與篩選，不強制門檻 */
export const HALL_OF_FAME_KINDS = ['major_event', 'season_champion', 'other'] as const;
export type HallOfFameKind = (typeof HALL_OF_FAME_KINDS)[number];

export const HALL_OF_FAME_KIND_LABELS: Record<HallOfFameKind, string> = {
  major_event: '大賽',
  season_champion: '賽季積分第一',
  other: '紀念',
};

export type HallOfFamePlacement = 1 | 2 | 3;

/** 戰隊的榮譽陣容人數：一位隊長加上貢獻度最高的七位。其餘隊員照樣收錄，前台另外列出 */
export const HALL_OF_FAME_TEAM_HONOR_PEOPLE = 8;

/** 戰隊隊員的貢獻度名次，前三名有特殊顯示 */
export type HallOfFameContributionRank = 1 | 2 | 3;

export const HALL_OF_FAME_PLACEMENT_LABELS: Record<HallOfFamePlacement, string> = { 1: '冠軍', 2: '亞軍', 3: '季軍' };

/** 外框輪廓：chamfer 為登入證切角（左上、右下），照片跟著裁角；後台上傳的外框一律視為 square */
export type HallOfFameFrameShape = 'chamfer' | 'square';

export interface HallOfFameFrameDefinition {
  id: string;
  name: string;
  staticUrl: string;
  animatedUrl: string | null;
  shape: HallOfFameFrameShape;
}

/** 內建外框。目前只有一款，項目可指定外框，之後加款式只要在這裡或後台新增 */
export const BUILTIN_HALL_OF_FAME_FRAMES: readonly HallOfFameFrameDefinition[] = [
  {
    id: 'classic',
    name: '星耀登入證框',
    staticUrl: '/hall-of-fame/classic/frame.png',
    animatedUrl: '/hall-of-fame/classic/frame.webp',
    shape: 'chamfer',
  },
];
export const DEFAULT_HALL_OF_FAME_FRAME_ID = 'classic';

export interface HallOfFameFrameConfig extends HallOfFameFrameDefinition {
  /** 後台換過圖片 */
  custom: boolean;
  updatedAt: string | null;
}

export interface HallOfFamePerson {
  /** 帳號已刪除或不是會員時為 null，只顯示名字 */
  userId: number | null;
  name: string;
  avatarUrl: string | null;
  /** 戰隊類別才會用到 */
  captain: boolean;
  contributionRank: HallOfFameContributionRank | null;
}

export interface HallOfFameTeam {
  /** 戰隊已刪除時為 null */
  id: number | null;
  name: string;
  logoUrl: string | null;
}

export interface HallOfFamePlacing {
  placement: HallOfFamePlacement;
  /** 戰隊類別才有 */
  team: HallOfFameTeam | null;
  people: HallOfFamePerson[];
}

/** 戰隊類別每個名次一頁：列表上每頁一張卡 */
export interface HallOfFameCardPlacement {
  placement: HallOfFamePlacement;
  /** 同名次並列時以頓號分隔 */
  teamName: string;
  /** 那一頁的照片：有上傳用上傳的，沒有時用該名次戰隊的頭像；都沒有時為 null */
  photoUrl: string | null;
}

/** 前台網格的一格 */
export interface HallOfFameCard {
  id: number;
  category: HallOfFameCategory;
  kind: HallOfFameKind;
  title: string;
  achievedOn: string;
  /** 代表照片：個人類別為主照片，戰隊類別為冠軍那一頁的照片（沒上傳時是冠軍戰隊頭像） */
  photoUrl: string | null;
  frameId: string;
  /** 冠軍名稱：戰隊類別為隊名，個人類別為選手名（同列冠軍以頓號分隔） */
  champion: string;
  /** 戰隊類別：有填寫的名次（冠亞季軍各一頁）；個人類別為空陣列 */
  placements: HallOfFameCardPlacement[];
}

export interface HallOfFameBoard {
  backgroundUrl: string | null;
  frames: HallOfFameFrameDefinition[];
  entries: HallOfFameCard[];
}

export interface HallOfFameDetail extends HallOfFameCard {
  description: string;
  event: { id: number; name: string } | null;
  season: { id: number; name: string } | null;
  frame: HallOfFameFrameDefinition;
  placings: HallOfFamePlacing[];
  /** 各名次實際上傳的照片（選填）：個人類別為獨照；戰隊類別為冠亞季軍各自一頁的照片 */
  placementPhotos: Partial<Record<HallOfFamePlacement, string>>;
}

export interface HallOfFameStaffEntry extends HallOfFameDetail {
  published: boolean;
  updatedAt: string;
}

/** 後台送出的名次 */
export interface HallOfFamePlacingInput {
  placement: HallOfFamePlacement;
  teamId?: number | null;
  teamName?: string;
  people: { userId?: number | null; name?: string; captain?: boolean; contributionRank?: HallOfFameContributionRank | null }[];
}

export interface HallOfFameEntryInput {
  category: HallOfFameCategory;
  kind: HallOfFameKind;
  title: string;
  achievedOn: string;
  eventId: number | null;
  seasonId: number | null;
  frameId: string | null;
  description: string;
  published: boolean;
  placings: HallOfFamePlacingInput[];
}

/** 「從賽事／賽季帶入」的建議名次 */
export interface HallOfFamePrefill {
  title: string;
  achievedOn: string;
  participants: number | null;
  placings: HallOfFamePlacing[];
}

export interface HallOfFameBackground {
  url: string | null;
}
