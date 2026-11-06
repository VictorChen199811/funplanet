export const EVENT_FORMATS = ['single_elimination', 'swiss', 'round_robin'] as const;
export type EventFormat = (typeof EVENT_FORMATS)[number];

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
  swiss: '瑞士制',
  round_robin: '循環賽',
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

export const STAFF_ROLES = ['admin', 'staff', 'referee'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  admin: '管理員',
  staff: '工作人員',
  referee: '裁判',
};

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
  qualifiers: SeasonQualifiers;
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
}

export interface PublicConfig {
  venues: Venue[];
  seasons: Season[];
  currentSeasonId: number | null;
  teams: TeamSummary[];
  googleEnabled: boolean;
  devLoginEnabled: boolean;
  pushPublicKey: string | null;
}

export interface FormatOptions {
  seeding: 'registration' | 'random';
  thirdPlaceMatch: boolean;
  swissRounds: number;
  pointsToWin: number;
}

export interface EventSummary {
  id: number;
  name: string;
  venueId: string;
  seasonId: number | null;
  startsAt: string;
  state: EventState;
  format: EventFormat;
  capacity: number;
  entryFee: number;
  confirmed: number;
  waitlisted: number;
  checkedIn: number;
  registrationOpensAt: string | null;
  registrationClosesAt: string | null;
}

export interface EventDetail extends EventSummary {
  description: string;
  prizes: string;
  formatOptions: FormatOptions;
  publicRoster: boolean;
  roster: RosterEntry[];
  myEntry: MyEntry | null;
}

export interface RosterEntry {
  entryId: number;
  name: string;
  teamName: string | null;
  status: EntryStatus;
  checkedIn: boolean;
  finalRank: number | null;
}

export interface MyEntry {
  id: number;
  status: EntryStatus;
  position: number;
  waitlistPosition: number | null;
  checkedIn: boolean;
}

export interface MatchView {
  id: number;
  round: number;
  slot: number;
  bracket: 'main' | 'third';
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
  entryId: number;
  name: string;
  teamName: string | null;
}

export interface EventBoard {
  eventId: number;
  state: EventState;
  format: EventFormat;
  pointsToWin: number;
  matches: MatchView[];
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
  rank: number;
  points: number;
  participants: number;
}

export interface PlayerRanking {
  userId: number;
  rank: number;
  name: string;
  avatarUrl: string | null;
  teamName: string | null;
  points: number;
  champions: number;
  runnersUp: number;
  thirds: number;
  records: RankingRecord[];
}

export interface TeamRanking {
  teamId: number;
  rank: number;
  name: string;
  logoUrl: string | null;
  venueId: string | null;
  points: number;
  members: { userId: number; name: string; points: number }[];
}

export interface Activity {
  season: Season;
  individual: { slots: number; qualified: PlayerRanking[] };
  team: { slots: number; qualified: TeamRanking[] };
}

export interface Member {
  id: number;
  memberNo: string;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
  bio: string;
  instagram: string;
  team: TeamSummary | null;
  isCaptain: boolean;
  profileComplete: boolean;
}

export interface MemberEntry {
  id: number;
  eventId: number;
  eventName: string;
  venueId: string;
  startsAt: string;
  eventState: EventState;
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

export interface StaffMe {
  id: number;
  username: string;
  displayName: string;
  role: StaffRole;
  mustChangePassword: boolean;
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
}

export interface StaffEventDetail extends EventDetail {
  entries: StaffEventEntry[];
}

export interface CheckInResult {
  entryId: number;
  name: string;
  memberNo: string;
  status: EntryStatus;
  alreadyCheckedIn: boolean;
}

export interface ScoreRecord {
  id: number;
  entryId: number;
  finish: FinishType;
  points: number;
  refereeName: string | null;
  createdAt: string;
}

export interface MatchDetail extends MatchView {
  eventId: number;
  eventName: string;
  lockedByStaffId: number | null;
  lockedByName: string | null;
  scores: ScoreRecord[];
  canCorrect: boolean;
}

export interface ApiError {
  error: string;
}
