import type { EventBoard, EventSummary, FinishType, HallOfFameDetail, HallOfFamePerson, HallOfFamePlacing, MatchPlayer } from './index.js';

/** 選手配戴中的裝飾（成就與裝飾稱號、頭像框、戰隊框、背景版），和前台對戰卡同一組欄位 */
export type DisplayDecoration = Pick<MatchPlayer, 'title' | 'decorationTitle' | 'teamFrameRank' | 'equippedFrameId' | 'titleFrameId' | 'rankingBar'>;

/** 投屏依賽事階段切換畫面：報到前後都顯示報到名單，開賽後顯示對戰，結束後顯示名次 */
export type DisplayPhase = 'check_in' | 'running' | 'finished';

export interface DisplayCheckInEntry extends DisplayDecoration {
  entryId: number;
  name: string;
  teamName: string | null;
  avatarUrl: string | null;
  checkedIn: boolean;
  checkedInAt: string | null;
}

export interface DisplayPlacing extends DisplayDecoration {
  rank: number;
  name: string;
  teamName: string | null;
  avatarUrl: string | null;
}

/** 本季排行榜前 10 名在這場賽事前後的名次；null 表示當時不在前 10 名 */
export interface DisplayRankChange extends DisplayDecoration {
  userId: number;
  name: string;
  teamName: string | null;
  avatarUrl: string | null;
  before: number | null;
  after: number | null;
  beforePoints: number;
  afterPoints: number;
}

/** 一次得分；投屏看到新的得分時播放終結方式的特效 */
export interface DisplayScore {
  id: number;
  matchId: number;
  /** 得分的選手（團體賽是實際得分的隊員） */
  name: string;
  avatarUrl: string | null;
  finish: FinishType;
  points: number;
  /** 對手名稱（團體賽是對方隊名）；輪空或對手未定時為 null */
  opponentName: string | null;
  /** 這一分之前與之後，得分方在這場比賽的累計分數 */
  scoreBefore: number;
  scoreAfter: number;
  /** 這一分當下，對手在這場比賽的累計分數 */
  opponentScore: number;
  createdAt: string;
}

export interface DisplayEvent {
  event: EventSummary;
  phase: DisplayPhase;
  checkIn: { checkedIn: number; total: number; entries: DisplayCheckInEntry[] };
  /** 開賽後才有 */
  board: EventBoard | null;
  /** 進行中時最近的得分，新的在前 */
  scores: DisplayScore[];
  /** 結束後的名次，依名次排列 */
  placings: DisplayPlacing[];
  /** 結束後本季排行榜前 10 名的變化；沒有賽季或前 10 名沒有變動時為 null */
  rankChanges: DisplayRankChange[] | null;
}

export interface DisplaySnapshot {
  screenName: string;
  venueName: string;
  /** 後台指定了固定顯示的賽事 */
  pinned: boolean;
  events: DisplayEvent[];
  /** 今天沒有賽事時，顯示下一場 */
  next: EventSummary | null;
  now: string;
  /** 功能關閉、由站長登入的瀏覽器預覽中；電視上看不到這個畫面 */
  preview?: boolean;
  /** 近期入選、已公開的名人堂（新的在前），穿插在賽事輪播與待機畫面 */
  hallOfFame: DisplayHallOfFame[];
}

export interface DisplayHallOfFamePerson extends HallOfFamePerson, DisplayDecoration {}

export interface DisplayHallOfFamePlacing extends Omit<HallOfFamePlacing, 'people'> {
  people: DisplayHallOfFamePerson[];
}

/** 名人堂項目：和前台詳情頁同一份資料，選手另外帶上配戴中的裝飾 */
export interface DisplayHallOfFame extends Omit<HallOfFameDetail, 'placings'> {
  placings: DisplayHallOfFamePlacing[];
}

/** 後台的投屏螢幕 */
export interface DisplayScreen {
  id: number;
  name: string;
  pinnedEventId: number | null;
  pinnedEventName: string | null;
  createdAt: string;
  lastSeenAt: string | null;
}

/** 新增或重新產生網址時才看得到完整網址，之後只存雜湊 */
export interface DisplayScreenWithUrl extends DisplayScreen {
  url: string;
  /** 網址的 QR code（SVG），用手機掃了直接投到電視 */
  qrSvg: string;
}
