import type { AvatarFrameConfig } from './avatarFrames.js';
import type { BetLimits } from './betting.js';
export * from './avatarFrames.js';
export * from './hallOfFame.js';
export * from './decorationOrigins.js';
export * from './challenges.js';
export * from './stampCard.js';
export * from './betting.js';
export * from './display.js';
export const EVENT_FORMATS = ['single_elimination', 'swiss', 'round_robin', 'heats', 'team', 'team_round_robin'] as const;
export type EventFormat = (typeof EVENT_FORMATS)[number];

/** 賽事的遊戲種類；各遊戲有各自的賽季排行榜 */
export const GAMES = ['beyblade', 'mini4wd', 'coin', 'pokemon_dice'] as const;
export type Game = (typeof GAMES)[number];

export const GAME_LABELS: Record<Game, string> = {
  beyblade: '戰鬥陀螺',
  mini4wd: '四驅車',
  coin: '逆轉金幣',
  pokemon_dice: '寶可夢骰',
};

/** 各遊戲可用的賽制；第一個是預設值 */
export const GAME_FORMATS: Record<Game, readonly EventFormat[]> = {
  beyblade: ['single_elimination', 'swiss', 'round_robin', 'team', 'team_round_robin'],
  mini4wd: ['heats'],
  coin: ['single_elimination'],
  pokemon_dice: ['single_elimination', 'swiss', 'round_robin'],
};

/** 目前已經可以開賽、記錄成績的遊戲 */
export const PLAYABLE_GAMES: readonly Game[] = GAMES;

/** 每場只記勝負、不計得分的遊戲 */
export const WIN_ONLY_GAMES: readonly Game[] = ['coin', 'pokemon_dice'];

/** 前台要顯示的遊戲：照 GAMES 的順序，去掉後台關掉的；全部關掉時仍顯示第一個，頁面才有東西可看 */
export function visibleGames(hidden: readonly Game[]): Game[] {
  const shown = GAMES.filter((g) => !hidden.includes(g));
  return shown.length ? shown : [GAMES[0]];
}

/** 以隊伍為單位對戰的賽制：團體賽（隊伍單淘汰）與團體循環賽 */
export function isTeamFormat(format: EventFormat): boolean {
  return format === 'team' || format === 'team_round_robin';
}

/** 每位選手（或隊伍）與其他人各打一場的賽制 */
export function isRoundRobinFormat(format: EventFormat): boolean {
  return format === 'round_robin' || format === 'team_round_robin';
}

/** 用籤表打單淘汰的賽制；團體賽是隊伍之間的單淘汰 */
export function isEliminationFormat(format: EventFormat): boolean {
  return format === 'single_elimination' || format === 'team';
}

/** 可以開放買命（同一人或同一隊重複報名）的賽制；團體賽由隊長整隊再報名 */
export function allowsBuyBack(format: EventFormat): boolean {
  return format === 'single_elimination' || format === 'team';
}

/* ---------- 團體賽 ---------- */

/** 一支戰隊最多幾位副隊長 */
export const MAX_VICE_CAPTAINS = 2;

export const DEFAULT_TEAM_SIZE = 3;
export const MIN_TEAM_SIZE = 2;
export const MAX_TEAM_SIZE = 8;

/**
 * 賽事可以收幾筆正取報名。團體賽的 capacity 是隊伍數，報名仍是一人一筆，
 * 所以能收的人數是隊伍數乘上每隊人數；其他賽制的 capacity 就是人數。
 */
export function seatCount(format: EventFormat, capacity: number, teamSize: number | undefined): number {
  return isTeamFormat(format) ? capacity * (teamSize ?? DEFAULT_TEAM_SIZE) : capacity;
}

/** 團體賽的一支隊伍，只屬於這場賽事；選手可以自己建隊、用代碼加入，工作人員也可以現場分隊 */
export interface EventSquad {
  id: number;
  name: string;
  /** 隊長的報名；隊長離隊後由最早加入的隊員接任。工作人員建立、還沒有隊員的隊伍為 null */
  captainEntryId: number | null;
  members: { entryId: number; name: string }[];
  /** 買命時整隊再報名建出的隊伍，記著第一次報名的那隊；第一次報名的隊伍為 null */
  originSquadId: number | null;
  /** 加入代碼；只在工作人員的賽事資料裡提供 */
  joinCode?: string;
}

/** 自己在這場團體賽的隊伍 */
export interface MySquad {
  squadId: number;
  /** 隊伍與隊員；名單不公開時也看得到自己的隊伍 */
  squad: EventSquad;
  /** 自己的報名 */
  entryId: number;
  isCaptain: boolean;
  /** 分享給隊友的加入代碼 */
  joinCode: string;
  /** 這隊（含第一次報名）已經報名幾次；買命時隊長可以整隊再報名到 maxEntries 次 */
  timesEntered: number;
  /** 自己另外所在的隊伍（買命整隊再報名建出的隊伍） */
  otherSquads: EventSquad[];
}

/** 隊伍代碼：去掉容易看錯的 0、O、1、I */
export const SQUAD_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const SQUAD_CODE_LENGTH = 6;

/** 列表上顯示的賽制名稱 */
export function eventFormatLabel(e: { game: Game; format: EventFormat }): string | null {
  return FORMAT_LABELS[e.format];
}

/* ---------- 分組晉級（四驅車） ---------- */

export const DEFAULT_HEAT_SIZE = 4;
export const DEFAULT_HEAT_ADVANCE = 2;

export interface HeatRoundLayout {
  /** 每組人數 */
  groupSizes: number[];
  /** 每組晉級人數；決賽組為 0 */
  advances: number[];
}

/**
 * 分組晉級的整棵樹：人數超過一組上限就平均分組，各組取前 advance 名進下一輪，
 * 直到剩下一組決賽。每組至少淘汰 1 人，保證會收斂。
 */
export function heatLayout(players: number, size: number, advance: number): HeatRoundLayout[] {
  const rounds: HeatRoundLayout[] = [];
  let n = players;
  if (n < 1 || size < 2 || advance < 1) return rounds;
  while (n > size) {
    const groups = Math.ceil(n / size);
    const groupSizes = Array.from({ length: groups }, (_, i) => Math.floor(n / groups) + (i < n % groups ? 1 : 0));
    const advances = groupSizes.map((s) => Math.min(advance, s - 1));
    rounds.push({ groupSizes, advances });
    n = advances.reduce((sum, a) => sum + a, 0);
  }
  rounds.push({ groupSizes: [n], advances: [0] });
  return rounds;
}

export function heatLabel(h: { round: number; slot: number; final: boolean }): string {
  return h.final ? '決賽' : `第 ${h.round} 輪 第 ${h.slot + 1} 組`;
}

export interface HeatLaneView {
  lane: number;
  player: MatchPlayer | null;
  /** 還沒確定選手時，這個位置由哪一組的第幾名晉級，例如「第 1 輪 第 2 組 第 1 名」 */
  source: string | null;
  place: number | null;
  advanced: boolean;
}

export interface HeatView {
  id: number;
  round: number;
  slot: number;
  final: boolean;
  /** 這組取前幾名晉級；決賽組為 0 */
  advance: number;
  status: MatchStatus;
  lanes: HeatLaneView[];
  refereeName: string | null;
}

export interface HeatDetail extends HeatView {
  eventId: number;
  eventName: string;
  lockedByStaffId: number | null;
  lockedByName: string | null;
  canCorrect: boolean;
}

export function parseGame(value: unknown): Game {
  return typeof value === 'string' && (GAMES as readonly string[]).includes(value) ? (value as Game) : 'beyblade';
}

export const EVENT_STATES = ['draft', 'registration', 'check_in', 'running', 'finished', 'cancelled'] as const;
export type EventState = (typeof EVENT_STATES)[number];

export const ENTRY_STATUSES = ['confirmed', 'waitlisted', 'cancelled', 'no_show'] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

export const FINISH_TYPES = ['spin', 'over', 'burst', 'xtreme'] as const;
export type FinishType = (typeof FINISH_TYPES)[number];

export const FINISH_POINTS: Record<FinishType, number> = {
  spin: 1,
  over: 2,
  burst: 2,
  xtreme: 3,
};

export const FINISH_LABELS: Record<FinishType, string> = {
  spin: '旋轉',
  over: '擊飛',
  burst: '爆裂',
  xtreme: '極限',
};

export const FORMAT_LABELS: Record<EventFormat, string> = {
  single_elimination: '單淘汰',
  heats: '分組晉級',
  swiss: '瑞士制',
  round_robin: '循環賽',
  team: '團體賽',
  team_round_robin: '團體循環賽',
};

export const STATE_LABELS: Record<EventState, string> = {
  draft: '未公開',
  registration: '報名中',
  check_in: '報到中',
  running: '進行中',
  finished: '已結束',
  cancelled: '已取消',
};

export const ENTRY_STATUS_LABELS: Record<EntryStatus, string> = {
  confirmed: '正取',
  waitlisted: '候補',
  cancelled: '已取消',
  no_show: '未到',
};

/** keeper（館主）：只能登記被指定的館主挑戰，看不到賽事、判分與會員資料 */
export const STAFF_ROLES = ['admin', 'staff', 'referee', 'keeper'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  admin: '管理員',
  staff: '工作人員',
  referee: '裁判',
  keeper: '館主',
};

/** 最高權限只給這個帳號；其他帳號即使角色是管理員也沒有 */
export const OWNER_USERNAME = 'admin';

/** 工作人員以上都能幫選手報到；裁判要管理員開放才可以 */
export const canCheckInPlayers = (a: { role: StaffRole; canCheckIn: boolean }) => isFullStaff(a) || (a.role === 'referee' && a.canCheckIn);

/** 工作人員以上：看得到會員完整資料、可以登記所有館主挑戰 */
export const isFullStaff = (a: { role: StaffRole }) => a.role === 'admin' || a.role === 'staff';

export const isOwnerAccount = (a: { username: string; role: StaffRole }) => a.username === OWNER_USERNAME && a.role === 'admin';

export const MATCH_STATUSES = ['pending', 'ready', 'live', 'done'] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export interface Venue {
  id: string;
  name: string;
  address: string;
}

export interface Season {
  id: number;
  name: string;
  startsAt: string;
  endsAt: string;
  announcement: string;
  /** 活動頁公告圖；沒上傳時為 null */
  posterUrl: string | null;
  /** 排名頁最上方的圖片，依排名選項分開；沒上傳的選項不顯示 */
  rankingBanners: RankingBanners;
  qualifiers: SeasonQualifiers;
  /** 每隊只計本季得分最高的前 N 人，null 表示全員 */
  teamScoringLimit: number | null;
  /** 賽季紀念稱號用的簡稱；沒填時為 null，稱號改用賽季名稱 */
  titleShortName: string | null;
  /** 關閉後建立或修改賽事時不能再選這個賽季 */
  openForEvents: boolean;
  /** 這個賽季前台有開放的一番賞子榜單 */
  ichibanLists: IchibanList[];
}

/** 季後賽晉級名額 */
export interface SeasonQualifiers {
  individual: number;
  team: number;
}

export interface TeamSummary {
  id: number;
  name: string;
  venueId: string | null;
  logoUrl: string | null;
  /** 是否開放申請入隊 */
  recruiting: boolean;
}

/** 招募標語最多幾字 */
export const RECRUIT_MESSAGE_MAX = 60;
/** 戰隊名稱字數上限（後台與選手自建共用） */
export const TEAM_NAME_MAX = 24;
/** 戰隊公告最多幾字 */
export const TEAM_ANNOUNCEMENT_MAX = 500;

/** 戰隊招募設定；隊長與副隊長可以改 */
export interface TeamRecruit {
  recruiting: boolean;
  message: string;
  /** 人數上限；null 表示不限 */
  memberLimit: number | null;
}

/** 戰隊公告，只有隊員看得到；置頂的排最前面 */
export interface TeamAnnouncement {
  id: number;
  body: string;
  pinned: boolean;
  authorName: string | null;
  createdAt: string;
}

/** 公開戰隊頁上的隊員：依本季貢獻排序 */
export interface TeamProfileMember {
  userId: number;
  name: string;
  avatarUrl: string | null;
  captain: boolean;
  viceCaptain: boolean;
  /** 本季替戰隊拿到的積分 */
  points: number;
  /** 本季貢獻前三名才有，1～3 */
  contributionRank: number | null;
}

/** 公開戰隊頁 */
export interface TeamProfile {
  id: number;
  name: string;
  logoUrl: string | null;
  venueId: string | null;
  description: string;
  recruit: TeamRecruit;
  memberCount: number;
  /** 有人數上限而且已經額滿 */
  full: boolean;
  season: { id: number; name: string } | null;
  /** 本季戰隊排名；還沒有積分時為 null */
  rank: number | null;
  points: number;
  members: TeamProfileMember[];
}

/** 找戰隊列表的一筆：帳號頁挑戰隊時用 */
export interface TeamDirectoryEntry {
  id: number;
  name: string;
  logoUrl: string | null;
  venueId: string | null;
  description: string;
  recruit: TeamRecruit;
  captainName: string | null;
  memberCount: number;
  /** 有人數上限而且已經額滿 */
  full: boolean;
  /** 本季戰隊排名；還沒有積分時為 null */
  rank: number | null;
  points: number;
  createdAt: string;
}

export interface TeamMate {
  userId: number;
  name: string;
  avatarUrl: string | null;
  captain: boolean;
  viceCaptain: boolean;
}

/** 等隊長審核的入隊申請 */
export interface TeamJoinRequest {
  id: number;
  userId: number;
  name: string;
  avatarUrl: string | null;
  createdAt: string;
}

/** 選手自己送出、還在等隊長審核的申請 */
export interface MyTeamRequest {
  teamId: number;
  teamName: string;
  createdAt: string;
}

/** 登入選手自己的戰隊與隊員 */
export interface MyTeam {
  id: number;
  name: string;
  logoUrl: string | null;
  description: string;
  members: TeamMate[];
  /** 只有隊長與副隊長看得到；其他隊員是空陣列 */
  requests: TeamJoinRequest[];
  recruit: TeamRecruit;
  announcements: TeamAnnouncement[];
}

/** 選手進站時看到的懸浮公告。沒有在顯示時，公開設定裡是 null。 */
export interface SiteNotice {
  title: string;
  body: string;
  imageUrl: string | null;
  /** 內容或圖片一改就變，用來判斷要不要再顯示一次 */
  updatedAt: string;
}

export interface StaffSiteNotice extends SiteNotice {
  active: boolean;
}

/** 可以在儀表板開關的功能（只有 admin 帳號） */
export const FEATURE_KEYS = ['stampCard', 'shopBundles', 'display', 'betting'] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];
export type FeatureFlags = Record<FeatureKey, boolean>;

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  stampCard: '簽到表',
  shopBundles: '商城組合包',
  display: '店內投屏',
  betting: '猜誰贏',
};

export const FEATURE_HINTS: Record<FeatureKey, string> = {
  stampCard: '關閉時前台與後台都不會出現簽到表。',
  shopBundles: '關閉時商城與後台都不會出現組合包，也不能兌換；已兌換的兌換券照常領取或取消。',
  display: '在店裡的電視顯示報到、目前對戰、賽程與排名。關閉時投屏網址全部失效，後台也不會出現。',
  betting: '會員用點數猜單場勝方與賽事前三名，單場倍數依雙方歷史勝率與前三名次數計算。開啟後還要到每場賽事個別開放；關閉後不能再參加，已送出的照常結算。',
};

export interface PublicConfig {
  avatarFrames: AvatarFrameConfig[];
  teamRankingBars: TeamRankingBarConfig[];
  venues: Venue[];
  seasons: Season[];
  currentSeasonId: number | null;
  teams: TeamSummary[];
  /** 進站公告。未開啟，或標題、內文、圖片都空著時為 null */
  notice: SiteNotice | null;
  googleEnabled: boolean;
  devLoginEnabled: boolean;
  pushPublicKey: string | null;
  /** 管理員開關的功能 */
  features: FeatureFlags;
  /** 後台關掉、前台不顯示的遊戲 */
  hiddenGames: Game[];
}

/** 後台功能開關頁讀寫的設定 */
export interface FeatureSettings extends FeatureFlags, BetLimits {
  hiddenGames: Game[];
}

export interface FormatOptions {
  seeding: 'registration' | 'random';
  thirdPlaceMatch: boolean;
  swissRounds: number;
  pointsToWin: number;
  /** 取前幾名記名次與積分；淘汰賽同輪敗者在這個名次內會加打排位賽。null 表示全部排名 */
  placings: number | null;
  /** 瑞士制／循環賽結束後取前幾名打單淘汰決賽圈。null 表示不打 */
  playoffSize: number | null;
  /** 每人最多報名幾次（買命）。單淘汰與團體賽可以大於 1，每次報名在籤表上各占一個位置；團體賽是每隊最多報名幾次 */
  maxEntries: number;
  /** 開賽時鎖定：這場至少要分出前幾名（取 4 與獎項數較大者），淘汰賽依此加打季軍賽與排位賽 */
  classifyTo?: number | null;
  /** 開賽時鎖定：有人買第二條命時，籤表分半區，第一條命集中在上半區、第二條命以後在下半區，輪空先給第二條命以後 */
  lifeHalves?: boolean;
  /** 分組晉級：每組最多幾人 */
  heatSize?: number;
  /** 分組晉級：每組取前幾名進下一輪 */
  heatAdvance?: number;
  /** 團體賽：每隊幾人 */
  teamSize?: number;
  /** 團體賽：隊員各自拿名次積分，計入個人排行榜 */
  teamIndividualPoints?: boolean;
  /** 團體賽：隊員的名次積分計入各自所屬戰隊的排行榜 */
  teamClubPoints?: boolean;
}

/** 同一人第 2 次以後的報名，名字後面加上「#2」區分 */
export function lifeName(name: string, life: number): string {
  return life > 1 ? `${name} #${life}` : name;
}

/**
 * main 為賽事本身的賽程；playoff 為瑞士制／循環賽之後的決賽圈；
 * tiebreak 為循環賽勝場、得失分、總得分都相同時的加賽（冠軍賽、資格賽、名次決定戰）
 */
export const MATCH_STAGES = ['main', 'playoff', 'tiebreak'] as const;
export type MatchStage = (typeof MATCH_STAGES)[number];

/** 主籤表為 main；排位賽以名次區間命名，例如季軍賽 p3-4、5–8 名排位賽 p5-8 */
export type PlacementBracket = 'main' | `p${number}-${number}`;

/**
 * 循環賽加賽：每組完全同分的選手先打小循環（:rr）；小循環後仍完全同分的人，再打小淘汰賽（:x，含組內排位賽 :p）。
 * q 為卡在決賽圈晉級線上的資格賽，t 為其他名次；名次區間都用全場名次。
 * 例：t1-3:rr 冠軍賽小循環；t1-3:x1-3 小循環後三人仍同分的淘汰賽；t3-6:x3-6:p5-6 第 5 名決定戰。
 */
type TiebreakGroupCode = `${'q' | 't'}${number}-${number}`;
export type TiebreakBracket =
  | `${TiebreakGroupCode}:rr`
  | `${TiebreakGroupCode}:x${number}-${number}`
  | `${TiebreakGroupCode}:x${number}-${number}:p${number}-${number}`;

export type MatchBracket = PlacementBracket | TiebreakBracket;

export interface TiebreakGroupInfo {
  /** qualify：決賽圈晉級線上的資格賽；place：其他名次（含冠軍） */
  kind: 'qualify' | 'place';
  lo: number;
  hi: number;
}

/** 小循環，或小循環後仍同分的第 lo–hi 名淘汰賽（inner 為組內籤表：main 或以全場名次命名的排位賽） */
export type TiebreakPhase = { type: 'roundRobin' } | { type: 'elimination'; lo: number; hi: number; inner: PlacementBracket };

export interface TiebreakBracketInfo extends TiebreakGroupInfo {
  phase: TiebreakPhase;
}

const groupCode = (group: TiebreakGroupInfo): TiebreakGroupCode => `${group.kind === 'qualify' ? 'q' : 't'}${group.lo}-${group.hi}`;

export function tiebreakRoundRobinBracket(group: TiebreakGroupInfo): TiebreakBracket {
  return `${groupCode(group)}:rr`;
}

export function tiebreakEliminationBracket(group: TiebreakGroupInfo, lo: number, hi: number, inner: PlacementBracket = 'main'): TiebreakBracket {
  const phase = `${groupCode(group)}:x${lo}-${hi}` as const;
  return inner === 'main' ? phase : `${phase}:${inner}`;
}

export function parseTiebreakBracket(bracket: string): TiebreakBracketInfo | null {
  const m = /^([qt])(\d+)-(\d+):(?:(rr)|x(\d+)-(\d+)(?::(p\d+-\d+))?)$/.exec(bracket);
  if (!m) return null;
  const phase: TiebreakPhase = m[4]
    ? { type: 'roundRobin' }
    : { type: 'elimination', lo: Number(m[5]), hi: Number(m[6]), inner: (m[7] ?? 'main') as PlacementBracket };
  return { kind: m[1] === 'q' ? 'qualify' : 'place', lo: Number(m[2]), hi: Number(m[3]), phase };
}

/** 加賽組的分組鍵：同一組的小循環與淘汰賽共用 */
export function tiebreakGroupKey(bracket: string): string | null {
  const info = parseTiebreakBracket(bracket);
  return info ? groupCode(info) : null;
}

/** 加賽階段的分組鍵：小循環一個；每段再同分的淘汰賽（含其排位賽）各一個 */
export function tiebreakPhaseKey(bracket: string): string | null {
  const info = parseTiebreakBracket(bracket);
  if (!info) return null;
  return info.phase.type === 'roundRobin' ? `${groupCode(info)}:rr` : `${groupCode(info)}:x${info.phase.lo}-${info.phase.hi}`;
}

/** 加賽組的名稱：冠軍賽、資格賽、第 N 名決定戰、第 N–M 名加賽 */
export function tiebreakTitle(group: TiebreakGroupInfo): string {
  if (group.kind === 'qualify') return `資格賽（第 ${group.lo}–${group.hi} 名同分）`;
  if (group.lo === 1) return '冠軍賽';
  if (group.hi === group.lo + 1) return `第 ${group.lo} 名決定戰`;
  return `第 ${group.lo}–${group.hi} 名加賽`;
}

/** 小循環後仍同分的淘汰賽名稱 */
export function tiebreakEliminationTitle(group: TiebreakGroupInfo, lo: number, hi: number): string {
  if (group.kind === 'qualify') return `資格賽 再同分加賽（第 ${lo}–${hi} 名）`;
  return `${tiebreakTitle({ kind: 'place', lo, hi })}（小循環再同分）`;
}

export interface TiebreakSection<M> {
  key: string;
  title: string;
  /** 小循環場次 */
  roundRobin: M[];
  /** 小循環後仍同分的淘汰賽；bracket 換成組內籤表，可直接用一般淘汰賽籤表畫出來 */
  eliminations: { key: string; title: string; crown: string; matches: (Omit<M, 'bracket'> & { bracket: PlacementBracket })[] }[];
}

/** 賽程顯示用：把加賽依組、依階段分開 */
export function tiebreakSections<M extends { stage: MatchStage; bracket: string }>(matches: readonly M[]): TiebreakSection<M>[] {
  const sections = new Map<string, TiebreakSection<M> & { lo: number }>();
  for (const m of matches) {
    if (m.stage !== 'tiebreak') continue;
    const info = parseTiebreakBracket(m.bracket);
    const key = tiebreakGroupKey(m.bracket);
    if (!info || !key) continue;
    let section = sections.get(key);
    if (!section) {
      section = { key, title: tiebreakTitle(info), lo: info.lo, roundRobin: [], eliminations: [] };
      sections.set(key, section);
    }
    const phase = info.phase;
    if (phase.type === 'roundRobin') {
      section.roundRobin.push(m);
      continue;
    }
    const phaseKey = tiebreakPhaseKey(m.bracket)!;
    let elimination = section.eliminations.find((e) => e.key === phaseKey);
    if (!elimination) {
      // 淘汰賽決賽勝方拿到這段最前面的名次；只有真正的冠軍才標「冠軍」
      const crown = info.kind === 'place' && phase.lo === 1 ? '冠軍' : `第 ${phase.lo} 名`;
      elimination = { key: phaseKey, title: tiebreakEliminationTitle(info, phase.lo, phase.hi), crown, matches: [] };
      section.eliminations.push(elimination);
    }
    elimination.matches.push({ ...m, bracket: phase.inner });
  }
  return [...sections.values()].sort((a, b) => a.lo - b.lo).map(({ lo: _lo, ...section }) => section);
}

export function placementBracket(lo: number, hi: number): PlacementBracket {
  return `p${lo}-${hi}`;
}

export function placementRange(bracket: string): { lo: number; hi: number } | null {
  const m = /^p(\d+)-(\d+)$/.exec(bracket);
  return m ? { lo: Number(m[1]), hi: Number(m[2]) } : null;
}

export function bracketLabel(bracket: string): string | null {
  const range = placementRange(bracket);
  if (!range) return null;
  if (range.lo === 3 && range.hi === 4) return '季軍賽';
  if (range.hi === range.lo + 1) return `第 ${range.lo} 名決定戰`;
  return `${range.lo}–${range.hi} 名排位賽`;
}

function tiebreakMatchLabel(info: TiebreakBracketInfo, round: number): string {
  const phase = info.phase;
  if (phase.type === 'roundRobin') {
    const title = tiebreakTitle(info);
    return info.hi - info.lo + 1 > 2 ? `${title} 小循環 第 ${round} 輪` : title;
  }
  const range = placementRange(phase.inner);
  if (range) return range.hi === range.lo + 1 ? `加賽 第 ${range.lo} 名決定戰` : `加賽 ${range.lo}–${range.hi} 名排位賽`;
  const title = tiebreakEliminationTitle(info, phase.lo, phase.hi);
  return phase.hi - phase.lo + 1 > 2 ? `${title} 第 ${round} 輪` : title;
}

export function matchLabel(m: { stage: MatchStage; bracket: string; round: number }): string {
  const tiebreak = m.stage === 'tiebreak' ? parseTiebreakBracket(m.bracket) : null;
  if (tiebreak) return tiebreakMatchLabel(tiebreak, m.round);
  const label = bracketLabel(m.bracket) ?? `第 ${m.round} 輪`;
  return m.stage === 'playoff' ? `決賽圈 ${label}` : label;
}

export interface EventSummary {
  /** 賽事活動圖；沒上傳時為 null */
  coverUrl: string | null;
  id: number;
  name: string;
  venueId: string;
  seasonId: number | null;
  startsAt: string;
  state: EventState;
  game: Game;
  format: EventFormat;
  /** 名額：團體賽是隊伍數，其他賽制是人數 */
  capacity: number;
  /** 可收的正取報名人數；團體賽是 capacity × 每隊人數，其他賽制等於 capacity */
  seats: number;
  /** 團體賽每隊人數；其他賽制為 null */
  teamSize: number | null;
  entryFee: number;
  /** 完賽後每位參賽選手可獲得的商城點數；0 表示不發 */
  participationPoints: number;
  /** 完賽後每位參賽選手各加的賽季積分（不論名次，買幾次命就加幾次）；0 表示不給 */
  attendancePoints: number;
  confirmed: number;
  waitlisted: number;
  checkedIn: number;
  registrationOpensAt: string | null;
  registrationClosesAt: string | null;
}

/** 一場賽事最多幾張活動圖 */
export const MAX_EVENT_PHOTOS = 12;

export interface EventPhoto {
  id: number;
  url: string;
}

/** 賽事頁的一個獎品。名次由清單順序決定，第一筆是冠軍 */
export interface EventPrize {
  name: string;
}

const PRIZE_PLACES = ['冠軍', '亞軍', '季軍', '殿軍'] as const;
const PRIZE_DIGITS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

/** 第 index 筆獎項的名次。0 起算：冠軍、亞軍、季軍、殿軍，其後為第五名、第六名 */
/** 每場至少分出的名次數 */
export const MIN_RANKED_PLACES = 4;

/** 每場要分出並顯示的名次數：至少前 4 名，獎項超過 4 個時依獎項數 */
export function rankedPlaces(prizes: readonly { name: string }[]): number {
  return Math.max(MIN_RANKED_PLACES, prizes.filter((prize) => prize.name.trim()).length);
}

export function prizePlace(index: number): string {
  if (index < PRIZE_PLACES.length) return PRIZE_PLACES[index]!;
  const place = index + 1;
  const tens = Math.floor(place / 10);
  const ones = place % 10;
  const words = tens === 0 ? PRIZE_DIGITS[ones]! : `${tens === 1 ? '' : PRIZE_DIGITS[tens]}十${ones === 0 ? '' : PRIZE_DIGITS[ones]}`;
  return `第${words}名`;
}

export type DecorationKind = 'avatarFrame' | 'customTitle' | 'rankingBar';

export const DECORATION_KIND_LABELS: Record<DecorationKind, string> = {
  avatarFrame: '頭像框',
  customTitle: '稱號',
  rankingBar: '背景版',
};

/** 參加這場比賽可以拿到的裝飾 */
export interface EventDecoration {
  kind: DecorationKind;
  id: string;
  name: string;
  staticUrl: string;
}

export interface EventDetail extends EventSummary {
  /** 完賽後每位參賽選手可獲得的裝飾；沒設定或裝飾已停用時為 null */
  participationDecoration: EventDecoration | null;
  description: string;
  prizes: EventPrize[];
  /** 這場開放下注（還要看功能總開關） */
  bettingEnabled: boolean;
  formatOptions: FormatOptions;
  publicRoster: boolean;
  roster: RosterEntry[];
  /** 團體賽的隊伍；其他賽制或不公開名單時為空 */
  squads: EventSquad[];
  /** 自己在這場團體賽的隊伍；沒有隊伍或不是團體賽時為 null */
  mySquad: MySquad | null;
  /** 自己在這場的報名，依報名先後；買命時會有多筆 */
  myEntries: MyEntry[];
  photos: EventPhoto[];
}

export interface RosterEntry {
  entryId: number;
  name: string;
  teamName: string | null;
  status: EntryStatus;
  checkedIn: boolean;
  finalRank: number | null;
  /** 以下只在賽事結束、有名次的選手才有值，供前台名次套用裝飾 */
  userId?: number;
  points?: number | null;
  avatarUrl?: string | null;
  title?: EarnedTitleRef | null;
  decorationTitle?: UploadedTitleRef | null;
  teamFrameRank?: TeamFrameRank | null;
  equippedFrameId?: string | null;
  /** 套用中、而且目前仍持有的成就頭像框；和成就稱號分開設定 */
  titleFrameId?: string | null;
  rankingBar?: WornRankingBar | null;
}

export interface MyEntry {
  id: number;
  life: number;
  status: EntryStatus;
  position: number;
  waitlistPosition: number | null;
  checkedIn: boolean;
}

export interface MatchView {
  id: number;
  round: number;
  slot: number;
  stage: MatchStage;
  bracket: MatchBracket;
  status: MatchStatus;
  player1: MatchPlayer | null;
  player2: MatchPlayer | null;
  score1: number;
  score2: number;
  winnerEntryId: number | null;
  refereeName: string | null;
  isBye: boolean;
}

export interface MatchPlayer {
  avatarUrl?: string | null;
  title?: EarnedTitleRef | null;
  decorationTitle?: UploadedTitleRef | null;
  teamFrameRank?: TeamFrameRank | null;
  equippedFrameId?: string | null;
  /** 套用中、而且目前仍持有的成就頭像框；和成就稱號分開設定 */
  titleFrameId?: string | null;
  rankingBar?: WornRankingBar | null;
  entryId: number;
  /** 個人頁 /players/:userId 用；團體賽的隊伍沒有 */
  userId?: number;
  name: string;
  teamName: string | null;
  /** 團體賽：這一方是隊伍，name 為隊名，這裡是出賽隊員 */
  members?: { entryId: number; name: string }[];
}

export interface EventBoard {
  eventId: number;
  state: EventState;
  game: Game;
  format: EventFormat;
  pointsToWin: number;
  matches: MatchView[];
  /** 分組晉級賽事的各組；其他賽制為空 */
  heats: HeatView[];
  standings: StandingRow[];
  updatedAt: string;
}

export interface StandingRow {
  entryId: number;
  name: string;
  teamName: string | null;
  wins: number;
  losses: number;
  pointDiff: number;
  rank: number;
}

export interface RankingRecord {
  eventId: number | null;
  eventName: string;
  date: string;
  venueId: string;
  /** 這場的名次；0 表示沒有名次、只拿到參賽積分（積分調整也是 0） */
  rank: number;
  points: number;
  participants: number;
  /** 這場每條命各自的名次與積分（名次好的在前），加總等於 points；積分調整為空陣列 */
  placings: RankingPlacing[];
}

export interface RankingPlacing {
  /** 0 表示這條命沒有名次、只拿到參賽積分 */
  rank: number;
  points: number;
  /** 名次積分；rankPoints + attendancePoints = points */
  rankPoints: number;
  /** 參賽積分 */
  attendancePoints: number;
}

export interface PlayerRanking {
  userId: number;
  rank: number;
  name: string;
  avatarUrl: string | null;
  teamName: string | null;
  title: EarnedTitleRef | null;
  decorationTitle: UploadedTitleRef | null;
  /** 有套用、而且戰隊在所查賽季是前三名時才有值 */
  teamFrameRank: TeamFrameRank | null;
  equippedFrameId: string | null;
  /** 套用中、而且目前仍持有的成就頭像框；和成就稱號分開設定 */
  titleFrameId: string | null;
  /** 配戴中、且仍啟用的背景版；沒有時整列維持原本樣子 */
  rankingBar: WornRankingBar | null;
  instagram: string;
  bio: string;
  points: number;
  champions: number;
  runnersUp: number;
  thirds: number;
  records: RankingRecord[];
}

/** 由工作人員手動給分的額外排行榜，不連動賽事與戰隊積分 */
export const STAFF_BOARDS = ['claw', 'ichiban'] as const;
export type StaffBoard = (typeof STAFF_BOARDS)[number];

export const STAFF_BOARD_LABELS: Record<StaffBoard, string> = {
  claw: '夾娃娃高手',
  ichiban: '一番賞達人',
};

/** 工作人員直接加減分的排行榜；一番賞改用抽賞登記，另外計算三個子榜單 */
export const MANUAL_BOARDS = ['claw'] as const;

export function parseStaffBoard(value: unknown): StaffBoard | null {
  return typeof value === 'string' && (STAFF_BOARDS as readonly string[]).includes(value) ? (value as StaffBoard) : null;
}

/** 一番賞達人底下的三個子榜單 */
export const ICHIBAN_LISTS = ['euro', 'africa', 'whale'] as const;
export type IchibanList = (typeof ICHIBAN_LISTS)[number];

export const ICHIBAN_LIST_LABELS: Record<IchibanList, string> = {
  euro: '歐洲榜',
  africa: '非洲榜',
  whale: '課長榜',
};

export function parseIchibanList(value: unknown): IchibanList | null {
  return typeof value === 'string' && (ICHIBAN_LISTS as readonly string[]).includes(value) ? (value as IchibanList) : null;
}

/** 算進歐洲榜的大賞，每抽中一個給幾分 */
export interface IchibanGrade {
  key: string;
  label: string;
  points: number;
}

/** 歐洲榜：points＝賽季大賞分數合計；rate＝每 10 抽平均大賞分數 */
export const ICHIBAN_EURO_METRICS = ['points', 'rate'] as const;
/** 非洲榜：total＝整季沒中大賞的抽數合計；streak＝最後一次中大賞之後連續槓龜的抽數 */
export const ICHIBAN_AFRICA_METRICS = ['total', 'streak'] as const;
/** 課長榜：draws＝總抽數；amount＝總消費金額 */
export const ICHIBAN_WHALE_METRICS = ['draws', 'amount'] as const;

export interface IchibanSettings {
  /** 單抽價格（元），登記時用來預填消費金額 */
  drawPrice: number;
  grades: IchibanGrade[];
  euro: { enabled: boolean; metric: (typeof ICHIBAN_EURO_METRICS)[number]; minDraws: number };
  africa: { enabled: boolean; metric: (typeof ICHIBAN_AFRICA_METRICS)[number]; minDraws: number };
  whale: { enabled: boolean; metric: (typeof ICHIBAN_WHALE_METRICS)[number] };
}

export const DEFAULT_ICHIBAN_SETTINGS: IchibanSettings = {
  drawPrice: 300,
  grades: [
    { key: 'a', label: 'A 賞', points: 10 },
    { key: 'b', label: 'B 賞', points: 6 },
    { key: 'c', label: 'C 賞', points: 3 },
    { key: 'last', label: '最後賞', points: 8 },
  ],
  euro: { enabled: true, metric: 'points', minDraws: 0 },
  africa: { enabled: true, metric: 'total', minDraws: 10 },
  whale: { enabled: true, metric: 'draws' },
};

/** 資料庫裡的設定可能是舊版或缺欄位，一律補成完整設定 */
export function normalizeIchibanSettings(raw: unknown): IchibanSettings {
  const d = DEFAULT_ICHIBAN_SETTINGS;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const int = (v: unknown, fallback: number, max: number) =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : fallback;
  const pick = <T extends string>(v: unknown, options: readonly T[], fallback: T) => (options.includes(v as T) ? (v as T) : fallback);
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
  const grades = Array.isArray(r.grades)
    ? r.grades
        .filter((g: any) => g && typeof g.key === 'string' && g.key && typeof g.label === 'string' && g.label.trim())
        .map((g: any) => ({ key: g.key, label: g.label.trim(), points: int(g.points, 0, 1000) }))
    : d.grades;
  return {
    drawPrice: int(r.drawPrice, d.drawPrice, 100000),
    grades,
    euro: { enabled: bool(r.euro?.enabled, d.euro.enabled), metric: pick(r.euro?.metric, ICHIBAN_EURO_METRICS, d.euro.metric), minDraws: int(r.euro?.minDraws, d.euro.minDraws, 10000) },
    africa: { enabled: bool(r.africa?.enabled, d.africa.enabled), metric: pick(r.africa?.metric, ICHIBAN_AFRICA_METRICS, d.africa.metric), minDraws: int(r.africa?.minDraws, d.africa.minDraws, 10000) },
    whale: { enabled: bool(r.whale?.enabled, d.whale.enabled), metric: pick(r.whale?.metric, ICHIBAN_WHALE_METRICS, d.whale.metric) },
  };
}

/** 前台榜單下方的計算說明，後台設定頁也拿來預覽 */
export function ichibanNote(list: IchibanList, settings: IchibanSettings): string {
  const grades = settings.grades.map((g) => `${g.label} ${g.points} 分`).join('、');
  const threshold = (min: number) => (min > 0 ? `本季累計滿 ${min} 抽才列入。` : '');
  switch (list) {
    case 'euro':
      return (
        (settings.euro.metric === 'rate' ? '依每 10 抽平均抽到的大賞分數排名，' : '依本季抽到的大賞分數合計排名，') +
        (grades ? `大賞計分：${grades}。` : '目前沒有設定大賞。') +
        threshold(settings.euro.minDraws)
      );
    case 'africa':
      return (
        (settings.africa.metric === 'streak'
          ? '依最後一次抽中大賞之後、連續沒中的抽數排名，抽中大賞就歸零。'
          : '依本季沒抽中任何大賞的抽數合計排名。') + threshold(settings.africa.minDraws)
      );
    case 'whale':
      return settings.whale.metric === 'amount' ? '依本季一番賞消費金額合計排名。' : '依本季一番賞總抽數排名。';
  }
}

/** 一筆抽賞登記裡抽中的大賞；label 留存當時的名稱，之後改名或刪掉也看得懂 */
export interface IchibanHit {
  key: string;
  label: string;
  count: number;
}

/** 一番賞子榜單：數值依設定不同，可能是分、抽或元 */
export interface IchibanBoard {
  list: IchibanList;
  enabled: boolean;
  unit: string;
  /** 前台說明這個榜怎麼算 */
  note: string;
  rows: (BoardRanking & { draws: number; hits: number })[];
}

/** 排名頁的每個選項：個人（各遊戲與工作人員排行榜）、戰隊（各遊戲） */
export type RankingSlot = `players:${Game}` | `players:${StaffBoard}` | `teams:${Game}`;

export const RANKING_SLOTS: readonly { slot: RankingSlot; label: string }[] = [
  ...GAMES.map((g) => ({ slot: `players:${g}` as RankingSlot, label: `個人｜${GAME_LABELS[g]}` })),
  ...STAFF_BOARDS.map((b) => ({ slot: `players:${b}` as RankingSlot, label: `個人｜${STAFF_BOARD_LABELS[b]}` })),
  ...GAMES.map((g) => ({ slot: `teams:${g}` as RankingSlot, label: `戰隊｜${GAME_LABELS[g]}` })),
];

export const RANKING_SLOT_KEYS = RANKING_SLOTS.map((s) => s.slot) as [RankingSlot, ...RankingSlot[]];

export type RankingBanners = Partial<Record<RankingSlot, string>>;

export interface BoardRanking {
  userId: number;
  rank: number;
  name: string;
  avatarUrl: string | null;
  teamName: string | null;
  title: EarnedTitleRef | null;
  decorationTitle: UploadedTitleRef | null;
  equippedFrameId: string | null;
  /** 套用中、而且目前仍持有的成就頭像框；和成就稱號分開設定 */
  titleFrameId: string | null;
  rankingBar: WornRankingBar | null;
  instagram: string;
  points: number;
}

/** 公開的個人簡介，不含信箱、點數與報到資訊 */
export interface PlayerProfile {
  id: number;
  name: string;
  avatarUrl: string | null;
  bio: string;
  instagram: string;
  lineCommunity: string;
  teamName: string | null;
  title: EarnedTitleRef | null;
  decorationTitle: UploadedTitleRef | null;
  /** 有套用、而且戰隊在目前賽季是前三名時才有值 */
  teamFrameRank: TeamFrameRank | null;
  equippedFrameId: string | null;
  /** 套用中、而且目前仍持有的成就頭像框；和成就稱號分開設定 */
  titleFrameId: string | null;
  /** 選手配戴中的背景版，簡介頁頭也一起顯示 */
  rankingBar: WornRankingBar | null;
  /** 配戴中背景版的 id，用來查出處；沒有配戴時為 null */
  rankingBarId: string | null;
  /** 配戴中所有背景版的 id，順序和 rankingBar、rankingBar.carousel 相同 */
  rankingBarIds: string[];
  /** 目前賽季；沒有任何賽季時為 null */
  currentSeasonId: number | null;
  /** 每個有成績的賽季 × 遊戲一筆，新賽季在前；名次與積分和該賽季排行榜一致 */
  seasonRecords: PlayerSeasonRecord[];
}

export interface PlayerSeasonRecord {
  seasonId: number;
  seasonName: string;
  game: Game;
  /** 該賽季該遊戲的個人排名；0 為特別展示 */
  rank: number;
  points: number;
  champions: number;
  runnersUp: number;
  thirds: number;
  /** 參加並取得名次的賽事場數，不含積分調整 */
  events: number;
  /** 各場成績與積分調整，新的在前 */
  records: RankingRecord[];
}

export interface TeamRanking {
  teamId: number;
  rank: number;
  name: string;
  logoUrl: string | null;
  venueId: string | null;
  description: string;
  points: number;
  /** 直接加減的戰隊積分，已經包含在 points 裡 */
  adjusted: number;
  members: { userId: number; name: string; points: number }[];
}

export interface Activity {
  season: Season;
  individual: { slots: number; qualified: PlayerRanking[] };
  team: { slots: number; qualified: TeamRanking[] };
}

export const TITLE_CATEGORIES = ['team', 'attendance', 'placing', 'battle', 'night', 'season', 'challenge'] as const;
export type TitleCategory = (typeof TITLE_CATEGORIES)[number];

export const TITLE_CATEGORY_LABELS: Record<TitleCategory, string> = {
  team: '戰隊',
  attendance: '參賽',
  placing: '名次',
  battle: '對戰',
  night: '夜貓子',
  season: '賽季',
  challenge: '館主',
};

/** 稀有度，1 最常見、5 最難取得；決定稱號在畫面上的份量。5 是各類別的頂點，只給極少數稱號 */
export type TitleTier = 1 | 2 | 3 | 4 | 5;

/** 戰隊頭像框：1 冠軍金框、2 亞軍銀框、3 季軍銅框 */
export type TeamFrameRank = 1 | 2 | 3;

/** 成就稱號：文字徽章，顏色與樣式由種類、稀有度決定 */
export interface EarnedTitleRef {
  id: string;
  name: string;
  category: TitleCategory;
  tier: TitleTier;
}

/** 管理員上傳的完整稱號圖 */
export interface UploadedTitleImage {
  staticUrl: string;
  animatedUrl: string | null;
}

export interface UploadedTitleRef {
  id: string;
  image: UploadedTitleImage;
}

export type TitleRef = EarnedTitleRef | UploadedTitleRef;

export function isUploadedTitle(title: TitleRef): title is UploadedTitleRef {
  return 'image' in title;
}

export interface TitleView extends EarnedTitleRef {
  description: string;
  target: number;
  /** 沒登入時為 null */
  current: number | null;
  unlocked: boolean;
  /** 職務類稱號沒有解鎖日 */
  unlockedAt: string | null;
  /** 目前持有的選手人數 */
  holders: number;
}

export interface TitleBoard {
  /** 成就類稱號只計實際參賽達這個人數的賽事 */
  minParticipants: number;
  titles: TitleView[];
  equippedId: string | null;
  signedIn: boolean;
}

/** 管理員上傳、發送給指定會員的稱號。畫面只顯示圖片。 */
export interface CustomTitleConfig {
  name: string;
  id: string;
  enabled: boolean;
  staticUrl: string;
  animatedUrl: string | null;
  updatedAt: string;
}

export function customTitleRef(title: Pick<CustomTitleConfig, 'id' | 'staticUrl' | 'animatedUrl'>): UploadedTitleRef {
  return { id: title.id, image: { staticUrl: title.staticUrl, animatedUrl: title.animatedUrl } };
}

export interface CustomTitleRecipient {
  userId: number;
  memberNo: string;
  displayName: string;
  grantedAt: string;
}

/** 蓋在個人排名整列上的上傳效果 */
export interface RankingBarImage {
  staticUrl: string;
  animatedUrl: string | null;
}

/** 選手配戴中的背景版；有設定輪播時，carousel 依序放接在後面播的其他條 */
export interface WornRankingBar extends RankingBarImage {
  carousel?: RankingBarImage[];
}

export interface RankingBarConfig extends RankingBarImage {
  name: string;
  id: string;
  enabled: boolean;
  updatedAt: string;
  /** 賽季結束自動發放的戰隊前三名背景版；一般背景版為 null。seasonId 在賽季刪除後為 null */
  seasonAward: { seasonId: number | null; rank: TeamFrameRank } | null;
}

/** 戰隊排行前三名的背景版，後台可更換圖片或停用 */
export interface TeamRankingBarConfig extends RankingBarImage {
  rank: TeamFrameRank;
  name: string;
  enabled: boolean;
  /** 是否使用後台上傳的圖片 */
  custom: boolean;
  updatedAt: string | null;
}

export const BUILTIN_TEAM_RANKING_BARS: readonly (RankingBarImage & { rank: TeamFrameRank; name: string })[] = [
  { rank: 1, name: '冠軍金色背景版', staticUrl: '/team-ranking-bars/champion-gold.png', animatedUrl: '/team-ranking-bars/champion-gold.webp' },
  { rank: 2, name: '亞軍銀色背景版', staticUrl: '/team-ranking-bars/runner-up-silver.png', animatedUrl: '/team-ranking-bars/runner-up-silver.webp' },
  { rank: 3, name: '季軍銅色背景版', staticUrl: '/team-ranking-bars/third-place-bronze.png', animatedUrl: '/team-ranking-bars/third-place-bronze.webp' },
];

export interface RankingBarRecipient {
  userId: number;
  memberNo: string;
  displayName: string;
  grantedAt: string;
}

/** 站長正以會員角度唯讀檢視前台 */
export interface ViewAsInfo {
  staffName: string;
  expiresAt: string;
}

export interface Member {
  /** 只有站長檢視會員角度時才有 */
  viewAs?: ViewAsInfo;
  avatarFrames: AvatarFrameConfig[];
  id: number;
  memberNo: string;
  displayName: string;
  email: string | null;
  /** 目前顯示的頭像：自訂頭像優先，其次是 Google 頭像 */
  avatarUrl: string | null;
  customAvatar: boolean;
  bio: string;
  instagram: string;
  /** 選手自行填寫的 LINE 社群名稱 */
  lineCommunity: string;
  team: TeamSummary | null;
  /** 沒有戰隊時送出的入隊申請，等隊長審核 */
  teamRequest: MyTeamRequest | null;
  isCaptain: boolean;
  /** 副隊長：可以審核申請、移出一般隊員、編輯戰隊介紹與圖像 */
  isViceCaptain: boolean;
  profileComplete: boolean;
  /** 配戴中、而且目前仍可顯示的成就稱號 */
  title: EarnedTitleRef | null;
  /** 配戴中、而且目前仍可顯示的裝飾稱號；和成就稱號同時顯示 */
  decorationTitle: UploadedTitleRef | null;
  /** 目前選定的成就稱號 */
  equippedTitleId: string | null;
  /** 目前選定的成就頭像框 */
  equippedTitleFrameId: string | null;
  /** 目前選定的裝飾稱號；停用時 decorationTitle 為 null，這裡仍保留選定 */
  equippedDecorationTitleId: string | null;
  /** 管理員發送、可自行配戴的稱號 */
  customTitles: CustomTitleConfig[];
  /** 目前選定的背景版；停用時排名不顯示，這裡仍保留選定 */
  equippedRankingBarId: string | null;
  /** 輪播中的背景版 id，依播放順序；沒有開輪播時是空陣列 */
  rankingBarCarousel: string[];
  /** 管理員發送、可自行配戴的背景版 */
  rankingBars: RankingBarConfig[];
  /** 有套用時，頭像改用本賽季戰隊名次框，成就頭像框、稱號與暱稱特效維持不變 */
  teamFrame: boolean;
  /** 所屬戰隊在本賽季的前三名；不是前三名或沒有戰隊時為 null */
  teamFrameRank: TeamFrameRank | null;
  equippedFrameId: string | null;
  /** 套用中、而且目前仍持有的成就頭像框；和成就稱號分開設定 */
  titleFrameId: string | null;
  /** 點數商城可用點數 */
  pointBalance: number;
  /** 下注派彩的獎勵點數：可以下注、兌換虛擬裝飾，不能兌換實體商品 */
  bonusBalance: number;
  /** 還沒填完選手資料時，填完可以拿到的註冊任務點數；已填完或沒有進行中的註冊任務時是 0 */
  signupReward: number;
}

/** 家長帳號底下可以切換的一個身分 */
export interface HouseholdProfile {
  id: number;
  memberNo: string;
  displayName: string;
  avatarUrl: string | null;
  /** true 是登入者本人，false 是由他管理的小孩 */
  self: boolean;
  profileComplete: boolean;
  pointBalance: number;
}

export interface Household {
  /** 實際登入的會員 */
  accountId: number;
  /** 目前操作的身分 */
  actingUserId: number;
  /** 登入者本人排第一，其次是小孩 */
  profiles: HouseholdProfile[];
  /** 登入者還能再建立幾個小孩帳號；本身是小孩帳號時為 0 */
  childSlots: number;
}

/** 一位家長最多可以管理的小孩帳號數 */
export const MAX_CHILDREN = 6;

export interface MemberEntry {
  id: number;
  eventId: number;
  eventName: string;
  venueId: string;
  startsAt: string;
  eventState: EventState;
  life: number;
  status: EntryStatus;
  waitlistPosition: number | null;
  checkedIn: boolean;
  finalRank: number | null;
}

export interface Notification {
  id: number;
  title: string;
  body: string;
  eventId: number | null;
  readAt: string | null;
  createdAt: string;
}

/** 站長正以這個工作人員帳號的身分唯讀檢視後台 */
export interface StaffViewAsInfo {
  ownerName: string;
  expiresAt: string;
}

export interface StaffMe {
  id: number;
  username: string;
  displayName: string;
  role: StaffRole;
  /** 裁判是否被開放幫選手報到；用 canCheckInPlayers 判斷 */
  canCheckIn: boolean;
  mustChangePassword: boolean;
  /** 綁定的 Google 信箱；沒有綁定時為 null */
  googleEmail: string | null;
  /** false：只能用 Google 登入，沒有密碼可以更改 */
  hasPassword: boolean;
  /** 被指定為館主的挑戰；裁判只能登記這些挑戰的勝負 */
  keeperChallengeIds: number[];
  /** 只有站長以其他身分檢視後台時才有；此時其餘欄位都是被檢視的帳號 */
  viewAs?: StaffViewAsInfo;
}

/** 只有這個帳號能看儀表板；帳號名稱建立後不能更改，所以用它辨識站長本人 */
export const DASHBOARD_USERNAME = 'admin';

export const canViewDashboard = (me: Pick<StaffMe, 'username'>) => me.username === DASHBOARD_USERNAME;

export const DASHBOARD_PERIODS = ['today', 'week', 'last_7_days', 'month', 'last_month', 'season'] as const;
export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number];

export const DASHBOARD_PERIOD_LABELS: Record<DashboardPeriod, string> = {
  today: '今日',
  week: '本週',
  last_7_days: '過去七天',
  month: '本月',
  last_month: '上月',
  season: '本賽季',
};

export interface DashboardEventRef {
  id: number;
  name: string;
  startsAt: string;
}

export interface DashboardRegistrationAlert extends DashboardEventRef {
  confirmed: number;
  capacity: number;
  registrationClosesAt: string | null;
}

/** 趨勢圖的一個點；日期為台北時間 YYYY-MM-DD，含起訖 */
export interface DashboardTrendPoint {
  date: string;
  endDate: string;
  income: number;
  checkedIn: number;
  joined: number;
  pointsIssued: number;
}

export interface DashboardTrend {
  /** 期間太長時以週為單位，週一起算 */
  unit: 'day' | 'week';
  points: DashboardTrendPoint[];
}

export interface Dashboard {
  period: DashboardPeriod;
  /** 統計區間的起訖（含起不含訖） */
  from: string;
  to: string;
  /** 期間選本賽季時的賽季名稱 */
  seasonName: string | null;
  todo: {
    pendingRedemptions: number;
    oldestPendingRedemptionAt: string | null;
    /** 已完賽但還沒結算積分與點數 */
    unfinalized: DashboardEventRef[];
    /** 快開賽卻還是草稿 */
    draftsSoon: DashboardEventRef[];
    /** 報名快額滿或快截止 */
    registration: DashboardRegistrationAlert[];
    lowStock: { id: number; name: string; stock: number }[];
  };
  events: {
    /** 期間內完賽的場次 */
    held: number;
    /** 這些場次的報名人次（正取＋未到），買命每條命各算一次 */
    registered: number;
    checkedIn: number;
    /** 報名人數：同一人在同一場只算一次，跨場次各算一次 */
    registeredPeople: number;
    checkedInPeople: number;
  };
  /** 依登記資料推算的收入（元）；網站不收款，不是實際入帳紀錄 */
  income: {
    /** 期間內完賽場次：報名費 × 已報到的報名筆數（買命與團體賽隊員各算一筆） */
    entryFees: number;
    /** 有收報名費的報到筆數 */
    paidEntries: number;
    /** 期間內登記的一番賞消費金額 */
    ichiban: number;
    ichibanDraws: number;
  };
  members: {
    total: number;
    joined: number;
    /** 期間內實際參賽的會員，跨場次與買命都只算一次 */
    participants: number;
    /** 近 30 天至少報到一次 */
    active30: number;
  };
  points: {
    /** 所有選手目前的點數餘額加總 */
    outstanding: number;
    issued: number;
    redeemed: number;
    /** 期間內選手用點數兌換最多次的商品，不含已取消與後台發送的兌換券 */
    topProducts: { id: number; name: string; count: number; points: number }[];
    /**
     * 期間內每位會員花費的點數（兌換扣除退回），由多到少，加總等於 redeemed。
     * 退回算在退回當天，跨期取消時可能是負數；剛好抵銷為 0 的會員不列出
     */
    spenders: { id: number; memberNo: string; name: string; points: number }[];
  };
  trend: DashboardTrend;
  ledger: { ok: boolean; problems: number };
}

export interface StaffEventEntry {
  id: number;
  userId: number;
  memberNo: string;
  name: string;
  teamName: string | null;
  status: EntryStatus;
  position: number;
  checkedInAt: string | null;
  reserved: boolean;
  finalRank: number | null;
  points: number | null;
  /** 團體賽所屬隊伍 */
  squadId: number | null;
}

/** 站長帳號 admin 指定的兩位會員：開賽時分在單淘汰籤表的不同半區，最快只會在冠亞戰相遇 */
export interface FinalPairSetting {
  /** 指定的兩位會員 user id；未指定為 null */
  userIds: [number, number] | null;
  /** 這場的賽制能不能指定（目前只有單淘汰） */
  supported: boolean;
  /** 開賽前才能更改 */
  editable: boolean;
}

export interface StaffEventDetail extends EventDetail {
  /** 已排入賽程的人數，結算時依此選用積分級距：一般賽事依命數（買命每條命各算一人），團體賽同一人只計一次 */
  participantCount: number;
  pointsRule: { bands: { maxParticipants: number | null; table: number[] }[] };
  /** 參賽裝飾的原始設定；裝飾停用時 participationDecoration 為 null，這裡仍保留 id */
  avatarFrameId: string | null;
  customTitleId: string | null;
  rankingBarId: string | null;
  entries: StaffEventEntry[];
}

/** 前台看到的一次抽獎結果 */
export interface EventDraw {
  id: number;
  createdAt: string;
  winners: { name: string; teamName: string | null }[];
  /** 抽獎當下可抽的人名，動畫輪播用 */
  pool: string[];
}

export interface EventDraws {
  draws: EventDraw[];
  /** 伺服器時間，前台用來判斷抽獎是不是剛發生 */
  now: string;
}

/** 前台在抽獎後這段時間內進來或輪詢到，才播放抽獎動畫 */
export const DRAW_ANIMATION_WINDOW_MS = 60_000;

/** 後台看到的抽獎紀錄 */
export interface StaffEventDraw {
  id: number;
  createdAt: string;
  winners: { userId: number; name: string; memberNo: string; teamName: string | null }[];
  poolSize: number;
  staffName: string | null;
}

/** 單淘汰開賽後能不能現場補報；只在進行中的單淘汰賽事提供 */
export interface LateEntryStatus {
  available: boolean;
  /** 不能補時的原因；可以補時為 null */
  reason: string | null;
  /** 補進來的選手首輪對上誰（原本輪空的選手） */
  opponent: string | null;
}

/** 已排好的賽程上替換選手：哪些人還能被換下、哪些報名了但不在賽程裡的人可以換上 */
export interface ReplacementStatus {
  /** 在賽程中、所有場次都還沒開打的選手 */
  outgoing: { entryId: number; name: string; teamName: string | null }[];
  /** 這場有報名、目前不在賽程中的選手（未到、候補） */
  candidates: { userId: number; name: string; memberNo: string; teamName: string | null; status: EntryStatus }[];
}

export interface CheckInResult {
  entryId: number;
  name: string;
  memberNo: string;
  status: EntryStatus;
  alreadyCheckedIn: boolean;
  /** 這次掃碼完成報到的筆數；買命的選手一次報到全部報名 */
  checkedInCount: number;
}

export interface ScoreRecord {
  id: number;
  entryId: number;
  /** 團體賽：實際得分的隊員；entryId 為隊伍那一方 */
  memberEntryId: number | null;
  finish: FinishType;
  points: number;
  refereeName: string | null;
  createdAt: string;
}

export interface MatchDetail extends MatchView {
  eventId: number;
  eventName: string;
  game: Game;
  lockedByStaffId: number | null;
  lockedByName: string | null;
  scores: ScoreRecord[];
  canCorrect: boolean;
  /** 賽事已結束時，管理員仍可刪除判分紀錄（勝負不能因此改變） */
  canDeleteAfterFinish: boolean;
}

/* ---------- 任務與點數商城（點數與賽季積分分開計算） ---------- */

export const MISSION_KINDS = ['event_participation', 'qr_scan', 'qr_single_use', 'signup', 'manual'] as const;
export type MissionKind = (typeof MISSION_KINDS)[number];

export const MISSION_KIND_LABELS: Record<MissionKind, string> = {
  event_participation: '參加比賽',
  qr_scan: '掃描 QR code',
  qr_single_use: '一次性 QR code',
  signup: '註冊會員（自動發放）',
  manual: '其他活動（只顯示）',
};

/** 掃描 QR code 任務多久可以再領一次；週以台北時間週一、月以每月 1 日起算 */
export const MISSION_REPEATS = ['none', 'daily', 'weekly', 'monthly'] as const;
export type MissionRepeat = (typeof MISSION_REPEATS)[number];

export const MISSION_REPEAT_LABELS: Record<MissionRepeat, string> = {
  none: '不重複（每人一次）',
  daily: '每天一次',
  weekly: '每週一次',
  monthly: '每月一次',
};

/** 這一期的稱呼：今日、本週、本月 */
export const MISSION_REPEAT_PERIODS: Record<Exclude<MissionRepeat, 'none'>, string> = {
  daily: '今日',
  weekly: '本週',
  monthly: '本月',
};

/** 各任務類型自己的設定；新增類型時在這裡加一個欄位 */
export interface MissionConfigs {
  /** weeklyCap：每人每週（台北時間週一起算）最多從這個任務拿幾點，null 表示不限 */
  event_participation: { weeklyCap: number | null };
  /** totalLimit：全部玩家合計最多能領幾次，null 表示不限；repeat：每人多久可以再領一次 */
  qr_scan: { totalLimit: number | null; repeat: MissionRepeat };
  /** 每張 QR 只能用一次；同一人掃不同張可以重複完成，沒有額外設定 */
  qr_single_use: Record<never, never>;
  /** 選手第一次填完選手資料（小孩帳號是建立時）自動發放，每人一次；新建或改成這個類型時會補發給已填完資料的會員，沒有額外設定 */
  signup: Record<never, never>;
  /** 只顯示在任務列表，點數由其他功能發（例如一番賞達人、夾娃娃），沒有額外設定 */
  manual: Record<never, never>;
}
export type MissionConfig = MissionConfigs[MissionKind];

/** 選手在商城看到的任務 */
export interface MissionView {
  id: number;
  kind: MissionKind;
  title: string;
  description: string;
  imageUrl: string | null;
  points: number;
  config: MissionConfig;
  startsAt: string | null;
  endsAt: string | null;
}

/** 選手自己看到的任務；completed 是掃碼任務在這一期（不重複的就是永遠）已經領過，或註冊任務已經發過 */
export interface MemberMissionView extends MissionView {
  completed: boolean;
}

export interface StaffMission extends MissionView {
  active: boolean;
  /** 是否顯示在選手商城的任務列表 */
  listed: boolean;
  claims: number;
  pointsGranted: number;
  createdAt: string;
  updatedAt: string;
}

/** 一次性 QR 任務的 QR 使用狀況 */
export interface MissionCodeStats {
  total: number;
  claimed: number;
  unused: number;
  voided: number;
}

export interface MissionCodePrint {
  id: number;
  url: string;
  svg: string;
}

/** 點數商城的商品分類 */
export interface ProductCategory {
  id: number;
  name: string;
  sort: number;
}

export interface StaffProductCategory extends ProductCategory {
  /** 停用的分類和裡面的商品不會出現在商城，也不能再選給商品 */
  enabled: boolean;
  /** 使用這個分類的商品數（含未上架與只供發券） */
  products: number;
  /** 其中上架中的商品數 */
  listed: number;
}

export interface ProductCategoryInput {
  name: string;
  sort: number;
  enabled: boolean;
}

/** 組合包裡的一個品項：引用另一個商品 */
export interface BundleItemInput {
  productId: number;
  quantity: number;
}

/** 組合包內容：兌換時照這份清單扣各品項庫存、發放裝飾 */
export interface BundleItem extends BundleItemInput {
  name: string;
  imageUrl: string | null;
  /** 裝飾類品項兌換後立即取得；其他品項到櫃台領取 */
  decoration: boolean;
}

export interface ShopProduct {
  avatarFrameId: string | null;
  customTitleId: string | null;
  rankingBarId: string | null;

  id: number;
  /** 上架前必須設定；沒有分類的商品只能維持未上架 */
  categoryId: number | null;
  categoryName: string | null;
  name: string;
  description: string;
  imageUrl: string | null;
  cost: number;
  /** null 表示不限量 */
  stock: number | null;
  perUserLimit: number | null;
  /** 組合包的內容；null 表示一般商品 */
  bundleItems: BundleItem[] | null;
}

/** 虛擬商品：裝飾，或只有裝飾的組合包。可以用獎勵點數兌換；其餘是實體商品，只能用商城點數 */
export function isVirtualProduct(p: Pick<ShopProduct, 'avatarFrameId' | 'customTitleId' | 'rankingBarId' | 'bundleItems'>): boolean {
  if (p.bundleItems) return p.bundleItems.length > 0 && p.bundleItems.every((i) => i.decoration);
  return Boolean(p.avatarFrameId || p.customTitleId || p.rankingBarId);
}

/** 扣點時先用獎勵點數，不夠再扣商城點數 */
export function splitSpend(amount: number, bonusBalance: number): { bonus: number; shop: number } {
  const bonus = Math.max(0, Math.min(amount, bonusBalance));
  return { bonus, shop: amount - bonus };
}

export interface ShopProductView extends ShopProduct {
  /** 自己已兌換（未取消）的數量 */
  mine: number;
}

export interface StaffProduct extends ShopProduct {
  active: boolean;
  /** 分類已停用：即使上架也不會出現在商城 */
  categoryEnabled: boolean;
  /** 只供後台發送兌換券，不會出現在點數商城 */
  voucherOnly: boolean;
  sort: number;
  redeemed: number;
  pending: number;
}

export const REDEMPTION_STATUSES = ['pending', 'fulfilled', 'cancelled'] as const;
export type RedemptionStatus = (typeof REDEMPTION_STATUSES)[number];

export const REDEMPTION_STATUS_LABELS: Record<RedemptionStatus, string> = {
  pending: '待領取',
  fulfilled: '已領取',
  cancelled: '已取消',
};

export interface Redemption {
  id: number;
  /** 早期後台發送的自訂品項兌換券沒有對應商品 */
  productId: number | null;
  productName: string;
  cost: number;
  status: RedemptionStatus;
  /** 後台發送（不扣點）的兌換券 */
  issued: boolean;
  issueNote: string | null;
  createdAt: string;
  fulfilledAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  /** 兌換組合包時的內容快照；null 表示一般商品 */
  bundleItems: RedemptionBundleItem[] | null;
}

/** 兌換當下的組合包內容，之後商品改名或調整內容都不影響 */
export interface RedemptionBundleItem {
  productId: number;
  name: string;
  quantity: number;
  decoration: boolean;
}

/** 組合包內容的一行摘要，例如「陀螺 ×1、發射器 ×2」 */
export function formatBundleItems(items: readonly { name: string; quantity: number }[]): string {
  return items.map((i) => `${i.name} ×${i.quantity}`).join('、');
}

export interface StaffRedemption extends Redemption {
  userId: number;
  memberNo: string;
  userName: string;
  issuedByName: string | null;
  fulfilledByName: string | null;
  cancelledByName: string | null;
}

export interface IssueVoucherInput {
  userId: number;
  /** 實體商品：只供發券或商城的商品都可以 */
  productId: number;
  quantity: number;
  note: string;
}

export const POINT_SOURCES = ['mission', 'event', 'redemption', 'refund', 'adjust', 'benefit', 'challenge', 'stamp', 'bet', 'bet_payout', 'bet_refund'] as const;
export type PointSource = (typeof POINT_SOURCES)[number];

/** shop 是商城點數；bonus 是下注派彩的獎勵點數，不能兌換實體商品 */
export const POINT_WALLETS = ['shop', 'bonus'] as const;
export type PointWallet = (typeof POINT_WALLETS)[number];

export const POINT_WALLET_LABELS: Record<PointWallet, string> = {
  shop: '商城點數',
  bonus: '獎勵點數',
};

export const POINT_SOURCE_LABELS: Record<PointSource, string> = {
  mission: '任務',
  event: '參加比賽',
  redemption: '兌換',
  refund: '退點',
  adjust: '手動調整',
  benefit: '福利',
  challenge: '館主挑戰',
  stamp: '簽到表',
  bet: '猜誰贏',
  bet_payout: '猜中獎勵',
  bet_refund: '猜誰贏退點',
};

/* ---------- 福利：一次發點數或裝飾給一群會員 ---------- */

/** 發給誰：全部會員，或某段期間內有參與紀錄的人；期間都以台北時間計 */
export const BENEFIT_RANGES = ['all', 'last_month', 'last_7_days', 'this_week', 'day'] as const;
export type BenefitRange = (typeof BENEFIT_RANGES)[number];

export const BENEFIT_RANGE_LABELS: Record<BenefitRange, string> = {
  all: '全部會員',
  last_month: '過去一個月',
  last_7_days: '過去七天',
  this_week: '本週',
  day: '特定日期',
};

/** 算「有參與」的活動：比賽要有報到，依賽事日期；一番賞、夾娃娃依登記時間 */
export const BENEFIT_ACTIVITIES = ['event', 'ichiban', 'claw'] as const;
export type BenefitActivity = (typeof BENEFIT_ACTIVITIES)[number];

export const BENEFIT_ACTIVITY_LABELS: Record<BenefitActivity, string> = {
  event: '比賽',
  ichiban: '一番賞',
  claw: '夾娃娃機',
};

export interface BenefitFilter {
  range: BenefitRange;
  /** range 是 day 時的台北日期 YYYY-MM-DD */
  date: string | null;
  /** range 是 all 時不看活動 */
  activities: BenefitActivity[];
}

export interface BenefitDecorationRef {
  kind: DecorationKind;
  id: string;
}

export interface BenefitRecipient {
  userId: number;
  memberNo: string;
  displayName: string;
  /** 已經有這次要發的裝飾，不會重複發 */
  ownsDecoration: boolean;
}

export interface BenefitPreview {
  /** 實際查詢的期間；全部會員時都是 null */
  from: string | null;
  to: string | null;
  recipients: BenefitRecipient[];
}

/** 後台的福利發放紀錄 */
export interface BenefitGrant {
  id: number;
  /** 每人發幾點，0 表示只發裝飾 */
  points: number;
  /** 發放當下的裝飾名稱；沒發裝飾時是 null */
  decoration: { kind: DecorationKind; id: string; name: string } | null;
  reason: string;
  filter: BenefitFilter;
  from: string | null;
  to: string | null;
  /** 實際有拿到東西的人數 */
  recipients: number;
  /** 拿到裝飾的人數（已經有的不算） */
  decorationRecipients: number;
  staffName: string;
  createdAt: string;
}

export interface PointLedgerEntry {
  id: number;
  delta: number;
  /** 這個錢包異動後的餘額 */
  balanceAfter: number;
  wallet: PointWallet;
  source: PointSource;
  reason: string;
  createdAt: string;
}

export interface StaffLedgerEntry extends PointLedgerEntry {
  userId: number;
  memberNo: string;
  userName: string;
  missionId: number | null;
  missionTitle: string | null;
  eventId: number | null;
  eventName: string | null;
  redemptionId: number | null;
  staffName: string | null;
  refKey: string;
  hash: string;
}

export interface ShopOverview {
  signedIn: boolean;
  balance: number;
  /** 獎勵點數：只能兌換虛擬裝飾（含只有裝飾的組合包），兌換時先扣 */
  bonusBalance: number;
  /** 有上架商品的分類，依排序 */
  categories: ProductCategory[];
  products: ShopProductView[];
  missions: MemberMissionView[];
  redemptions: Redemption[];
}

export interface MissionClaimResult {
  missionTitle: string;
  points: number;
  balance: number;
}

export interface LedgerProblem {
  userId: number;
  memberNo: string;
  userName: string;
  ledgerId: number | null;
  issue: string;
}

export interface LedgerVerifyResult {
  ok: boolean;
  users: number;
  entries: number;
  problems: LedgerProblem[];
}

export interface ApiError {
  error: string;
}

/* ---------- 稽核紀錄 ---------- */

/** 稽核報表的分類；每類對應一組 audit_logs.action */
export const AUDIT_CATEGORIES = ['event', 'season-points', 'board-points', 'shop-points', 'mission', 'product', 'redemption', 'appearance', 'challenge', 'stamp', 'member', 'account'] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export const AUDIT_CATEGORY_LABELS: Record<AuditCategory, string> = {
  event: '賽事',
  'season-points': '賽季積分',
  'board-points': '排行榜積分',
  'shop-points': '商城點數',
  mission: '任務',
  product: '商品',
  redemption: '兌換',
  appearance: '外觀',
  challenge: '館主挑戰',
  stamp: '簽到表',
  member: '會員',
  account: '工作人員帳號',
};

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'event.late-entry': '現場補報',
  'event.replace-entry': '替換賽程選手',
  'event.betting': '開關單場賽事猜誰贏',
  'event.betting.feature': '開關猜誰贏',
  'event.betting.limits': '修改猜誰贏投入上限',
  'event.draw': '賽事抽獎',
  'event.draw.clear': '清除抽獎結果',
  'event.finished-score.delete': '賽事結束後刪除判分紀錄',
  'member.view-as.start': '開始檢視會員角度',
  'member.view-as.end': '結束檢視會員角度',
  'staff.view-as.start': '開始以其他身分檢視後台',
  'staff.view-as.end': '結束以其他身分檢視後台',
  'season.points.adjust': '調整個人賽季積分',
  'season.team-points.adjust': '調整戰隊賽季積分',
  'season.board-points.adjust': '調整排行榜積分',
  'season.board-points.edit': '修改排行榜積分紀錄',
  'season.board-points.delete': '刪除排行榜積分紀錄',
  'season.ichiban.draw': '登記一番賞',
  'season.ichiban.edit': '修改一番賞登記',
  'season.ichiban.delete': '刪除一番賞登記',
  'season.ichiban.settings': '修改一番賞榜單設定',
  'points.adjust': '調整商城點數',
  'benefit.grant': '發放福利',
  'mission.create': '新增任務',
  'mission.update': '修改任務',
  'mission.delete': '刪除任務',
  'mission.rotate_qr': '重新產生任務 QR',
  'mission.create_codes': '產生一次性 QR',
  'mission.void_codes': '作廢一次性 QR',
  'product.create': '新增商品',
  'product.update': '修改商品',
  'product-category.create': '新增商品分類',
  'product-category.update': '修改商品分類',
  'product-category.delete': '刪除商品分類',
  'redemption.issue': '發送兌換券',
  'redemption.cancel': '取消兌換',
  'redemption.fulfill': '完成兌換',
  'avatar-frame.create': '新增頭像框',
  'avatar-frame.update': '修改頭像框',
  'avatar-frame.grant': '發放頭像框',
  'avatar-frame.revoke': '收回頭像框',
  'avatar-frame.delete': '刪除頭像框',
  'custom-title.create': '新增稱號',
  'custom-title.update': '修改稱號',
  'custom-title.grant': '發放稱號',
  'custom-title.revoke': '收回稱號',
  'custom-title.delete': '刪除稱號',
  'ranking-bar.create': '新增背景版',
  'ranking-bar.update': '修改背景版',
  'ranking-bar.grant': '發放背景版',
  'ranking-bar.revoke': '收回背景版',
  'ranking-bar.delete': '刪除背景版',
  'team-ranking-bar.update': '修改戰隊背景版',
  'hall-of-fame.create': '新增名人堂',
  'hall-of-fame.update': '修改名人堂',
  'hall-of-fame.photo': '更換名人堂照片',
  'hall-of-fame.delete': '刪除名人堂',
  'hall-of-fame-frame.update': '修改名人堂外框',
  'hall-of-fame-background.update': '修改名人堂背景',
  'challenge.create': '新增館主挑戰',
  'challenge.update': '修改館主挑戰',
  'challenge.reorder': '調整館主挑戰順序',
  'challenge.delete': '刪除館主挑戰',
  'challenge.milestone.create': '新增挑戰里程碑',
  'challenge.milestone.update': '修改挑戰里程碑',
  'challenge.milestone.delete': '刪除挑戰里程碑',
  'challenge.keepers.update': '指定館主帳號',
  'challenge.attempt.record': '登記挑戰勝負',
  'challenge.attempt.delete': '刪除挑戰紀錄',
  'stamp.tier.create': '新增簽到獎勵',
  'stamp.tier.update': '修改簽到獎勵',
  'stamp.tier.delete': '刪除簽到獎勵',
  'stamp.feature': '開關簽到表',
  'stamp.settings.update': '設定簽到表開始日期',
  'product.bundles.feature': '開關商城組合包',
  'event.game-visibility': '開關前台顯示的遊戲',
  'event.display.feature': '開關店內投屏',
  'event.display.create': '新增投屏螢幕',
  'event.display.update': '修改投屏螢幕',
  'event.display.rotate': '重新產生投屏網址',
  'event.display.delete': '刪除投屏螢幕',
};

/** 動作屬於哪一類；不認得的動作回傳 null */
export function auditCategoryOf(action: string): AuditCategory | null {
  if (action.startsWith('event.')) return 'event';
  if (action.startsWith('member.')) return 'member';
  if (action.startsWith('staff.')) return 'account';
  if (action === 'season.points.adjust' || action === 'season.team-points.adjust') return 'season-points';
  if (action.startsWith('season.board-points.') || action.startsWith('season.ichiban.')) return 'board-points';
  if (action === 'points.adjust' || action === 'benefit.grant') return 'shop-points';
  if (action.startsWith('mission.')) return 'mission';
  if (action.startsWith('product.') || action.startsWith('product-category.')) return 'product';
  if (action.startsWith('redemption.')) return 'redemption';
  if (action.startsWith('challenge.')) return 'challenge';
  if (action.startsWith('stamp.')) return 'stamp';
  if (action.startsWith('avatar-frame.') || action.startsWith('custom-title.') || action.startsWith('ranking-bar.') || action.startsWith('team-ranking-bar.') || action.startsWith('hall-of-fame')) return 'appearance';
  return null;
}

export interface AuditLogEntry {
  id: number;
  action: string;
  category: AuditCategory | null;
  entityType: string;
  entityId: string;
  summary: string;
  staffId: number;
  staffName: string;
  createdAt: string;
}

export interface AuditLogPage {
  items: AuditLogEntry[];
  total: number;
  page: number;
  pageSize: number;
}
