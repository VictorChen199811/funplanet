import type {
  BetStatus,
  BundleItemInput,
  RedemptionBundleItem,
  EntryStatus,
  EventFormat,
  EventPrize,
  EventState,
  FinishType,
  FormatOptions,
  IchibanHit,
  IchibanSettings,
  Game,
  HallOfFameCategory,
  HallOfFameKind,
  HallOfFamePlacement,
  MatchBracket,
  MatchStage,
  MatchStatus,
  MissionConfig,
  MissionKind,
  BenefitFilter,
  ChallengeRole,
  DecorationKind,
  PointSource,
  PointWallet,
  RankingBanners,
  RedemptionStatus,
  SeasonQualifiers,
  StaffBoard,
  StaffRole,
} from '@funplanet/shared';
import type { HeatSeat, PointsRule } from '@funplanet/domain';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

/** 前台進站時的一則懸浮公告。整站只有這一列。 */
export const siteNotice = pgTable('site_notice', {
  id: integer('id').primaryKey().default(1),
  active: boolean('active').notNull().default(false),
  title: text('title').notNull().default(''),
  body: text('body').notNull().default(''),
  imagePath: text('image_path'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 管理員開關的功能，整站只有一列；新功能預設關閉 */
export const featureFlags = pgTable('feature_flags', {
  id: integer('id').primaryKey().default(1),
  stampCard: boolean('stamp_card').notNull().default(false),
  shopBundles: boolean('shop_bundles').notNull().default(false),
  display: boolean('display').notNull().default(false),
  betting: boolean('betting').notNull().default(false),
  /** 下注上限：每人每場、每人每日（台北時間） */
  betMatchLimit: integer('bet_match_limit').notNull().default(50),
  betDailyLimit: integer('bet_daily_limit').notNull().default(200),
  /** 前台不顯示的遊戲 */
  hiddenGames: text('hidden_games').array().$type<Game[]>().notNull().default(sql`'{}'::text[]`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [check('feature_flags_single', sql`${t.id} = 1`)]);

export const venues = pgTable('venues', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  address: text('address').notNull().default(''),
  sort: integer('sort').notNull().default(0),
});

export const seasons = pgTable('seasons', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  startsAt: ts('starts_at').notNull(),
  endsAt: ts('ends_at').notNull(),
  announcement: text('announcement').notNull().default(''),
  /** 前台活動頁的公告圖 */
  posterPath: text('poster_path'),
  /** 前台排名頁最上方的圖片，每個排名選項各一張：選項 → 檔名 */
  rankingBanners: jsonb('ranking_banners').$type<RankingBanners>().notNull().default({}),
  rankZeroUserId: integer('rank_zero_user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
  qualifiers: jsonb('qualifiers').$type<SeasonQualifiers>().notNull().default({ individual: 0, team: 0 }),
  /** 每隊只計本季得分最高的前 N 人，null 表示全員 */
  teamScoringLimit: integer('team_scoring_limit'),
  /** 一番賞達人三個子榜單的設定；讀取時用 normalizeIchibanSettings 補齊 */
  ichibanSettings: jsonb('ichiban_settings').$type<Partial<IchibanSettings>>().notNull().default({}),
  /** 賽季結束後已把戰隊前三名背景版發給隊員的時間 */
  teamBarsAwardedAt: ts('team_bars_awarded_at'),
  /** 賽季紀念稱號用的簡稱；沒填就用賽季名稱 */
  titleShortName: text('title_short_name'),
  /** 賽季結束後已發放個人與戰隊前三名稱號的時間 */
  rankTitlesAwardedAt: ts('rank_titles_awarded_at'),
  /** 關閉後建立或修改賽事時不能再選這個賽季 */
  openForEvents: boolean('open_for_events').notNull().default(true),
  createdAt: createdAt(),
});

export const teams = pgTable('teams', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  venueId: text('venue_id').references(() => venues.id),
  logoPath: text('logo_path'),
  /** 隊長撰寫，展開戰隊排名時顯示在隊名下方 */
  description: text('description').notNull().default(''),
  captainUserId: integer('captain_user_id'),
  /** 是否開放申請入隊；關閉時已送出的申請仍可審核 */
  recruiting: boolean('recruiting').notNull().default(true),
  /** 招募標語，顯示在公開戰隊頁 */
  recruitMessage: text('recruit_message').notNull().default(''),
  /** 人數上限；空值表示不限，管理員分配不受限 */
  memberLimit: integer('member_limit'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  memberNo: text('member_no').notNull().unique(),
  displayName: text('display_name').notNull(),
  email: text('email'),
  /** Google 頭像，每次登入同步 */
  avatarUrl: text('avatar_url'),
  /** 選手自行上傳的頭像，有值時優先顯示 */
  avatarPath: text('avatar_path'),
  bio: text('bio').notNull().default(''),
  instagram: text('instagram').notNull().default(''),
  /** 選手填寫的 LINE 社群名稱，顯示在個人簡介 */
  lineCommunity: text('line_community').notNull().default(''),
  teamId: integer('team_id').references(() => teams.id),
  /** 副隊長：可以審核入隊申請、移出一般隊員、編輯戰隊介紹與圖像；換隊時取消 */
  viceCaptain: boolean('vice_captain').notNull().default(false),
  /** 成就稱號；顯示前會再確認仍持有 */
  equippedTitleId: text('equipped_title_id'),
  /** 成就頭像框（成就稱號的 id），和成就稱號分開配戴；顯示前會再確認仍持有該稱號 */
  equippedTitleFrameId: text('equipped_title_frame_id'),
  /** 管理員發送或兌換得到的裝飾稱號，和成就稱號分開配戴、同時顯示 */
  equippedDecorationTitleId: text('equipped_decoration_title_id'),
  /** 有套用時，頭像改用本賽季戰隊前三名框，稱號本身不變 */
  teamFrame: boolean('team_frame').notNull().default(false),
  equippedFrameId: text('equipped_frame_id'),
  /** 配戴中的背景版；輪播時是第一條。停用或收回後排名不再顯示 */
  equippedRankingBarId: text('equipped_ranking_bar_id'),
  /** 點數商城點數；只能和 point_ledger 在同一個交易裡一起更新 */
  pointBalance: integer('point_balance').notNull().default(0),
  /** 下注派彩得到的獎勵點數：可以下注、兌換虛擬裝飾，不能兌換實體商品；和 point_balance 一樣只能透過 point_ledger 更新 */
  bonusBalance: integer('bonus_balance').notNull().default(0),
  profileCompletedAt: ts('profile_completed_at'),
  /** 第一次下注時自己聲明已滿 18 歲的時間 */
  adultConfirmedAt: ts('adult_confirmed_at'),
  createdAt: createdAt(),
});

export const oauthAccounts = pgTable(
  'oauth_accounts',
  {
    provider: text('provider').notNull(),
    subject: text('subject').notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.subject] })],
);

/** 家長與小孩帳號的關係。小孩是完整的選手，但沒有自己的登入方式，由家長切換身分代為操作。 */
export const guardianships = pgTable(
  'guardianships',
  {
    id: serial('id').primaryKey(),
    guardianUserId: integer('guardian_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    childUserId: integer('child_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<'owner' | 'co'>().notNull().default('owner'),
    revokedAt: ts('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('guardianships_pair_idx').on(t.guardianUserId, t.childUserId),
    index('guardianships_child_idx').on(t.childUserId),
    check('guardianships_not_self', sql`${t.guardianUserId} <> ${t.childUserId}`),
  ],
);

export const staffAccounts = pgTable('staff_accounts', {
  id: serial('id').primaryKey(),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  /** false：從會員設為工作人員、只能用 Google 登入，passwordHash 是沒人知道的隨機值；重設密碼後變成 true */
  passwordSet: boolean('password_set').notNull().default(true),
  role: text('role').$type<StaffRole>().notNull(),
  mustChangePassword: boolean('must_change_password').notNull().default(true),
  active: boolean('active').notNull().default(true),
  /** 裁判能不能幫選手報到；工作人員以上一律可以，不看這個欄位 */
  canCheckIn: boolean('can_check_in').notNull().default(false),
  /** 綁定的 Google 帳號（OpenID sub）；綁定後可以用 Google 登入後台，同一個 Google 帳號只能綁一個工作人員帳號 */
  googleSub: text('google_sub').unique(),
  /** 綁定時的 Google 信箱，只用來顯示綁的是哪個帳號 */
  googleEmail: text('google_email'),
  /** 刪除後保留資料列，讓操作紀錄與賽事紀錄仍對得上；刪除的帳號不會出現在帳號列表 */
  deletedAt: ts('deleted_at'),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    kind: text('kind').$type<'member' | 'staff' | 'view' | 'staff_view'>().notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    staffId: integer('staff_id').references(() => staffAccounts.id, { onDelete: 'cascade' }),
    /** 家長切換到小孩身分時，選手端的操作都以這位小孩為準 */
    actingUserId: integer('acting_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** 站長以其他工作人員身分檢視後台時，被檢視的帳號；staffId 是站長本人 */
    viewStaffId: integer('view_staff_id').references(() => staffAccounts.id, { onDelete: 'cascade' }),
    expiresAt: ts('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_expires_idx').on(t.expiresAt)],
);

export const events = pgTable(
  'events',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    venueId: text('venue_id')
      .notNull()
      .references(() => venues.id),
    seasonId: integer('season_id').references(() => seasons.id),
    pointsRule: jsonb('points_rule').$type<PointsRule | null>(),
    startsAt: ts('starts_at').notNull(),
    state: text('state').$type<EventState>().notNull().default('draft'),
    /** 遊戲種類，開賽後不可修改 */
    game: text('game').$type<Game>().notNull().default('beyblade'),
    format: text('format').$type<EventFormat>().notNull().default('single_elimination'),
    formatOptions: jsonb('format_options')
      .$type<FormatOptions>()
      .notNull()
      .default({ seeding: 'random', thirdPlaceMatch: true, swissRounds: 4, pointsToWin: 4, placings: null, playoffSize: null, maxEntries: 1 }),
    capacity: integer('capacity').notNull().default(32),
    entryFee: integer('entry_fee').notNull().default(0),
    /** 完賽結算時每位參賽選手各拿到的商城點數；0 表示不發 */
    participationPoints: integer('participation_points').notNull().default(0),
    /** 完賽結算時每位參賽選手各加的賽季積分，不論名次、買幾次命就加幾次；0 表示不給 */
    attendancePoints: integer('attendance_points').notNull().default(0),
    /** 完賽結算時發給每位參賽選手的裝飾；最多一個，裝飾刪除時自動清空 */
    avatarFrameId: text('avatar_frame_id').references((): AnyPgColumn => avatarFrames.id, { onDelete: 'set null' }),
    customTitleId: text('custom_title_id').references((): AnyPgColumn => customTitles.id, { onDelete: 'set null' }),
    rankingBarId: text('ranking_bar_id').references((): AnyPgColumn => rankingBars.id, { onDelete: 'set null' }),
    prizes: jsonb('prizes').$type<EventPrize[]>().notNull().default([]),
    description: text('description').notNull().default(''),
    registrationOpensAt: ts('registration_opens_at'),
    registrationClosesAt: ts('registration_closes_at'),
    publicRoster: boolean('public_roster').notNull().default(true),
    rosterBuiltAt: ts('roster_built_at'),
    /** 站長帳號 admin 指定的兩位會員（user id），開賽時分在單淘汰籤表的不同半區；只有站長帳號 admin 看得到 */
    finalPair: jsonb('final_pair').$type<[number, number] | null>(),
    /** 這場開放下注（單場勝方、前三名）；和 finalPair 互斥 */
    bettingEnabled: boolean('betting_enabled').notNull().default(false),
    finalizedAt: ts('finalized_at'),
    /** 前台這場賽事頁最上方的圖片 */
    coverPath: text('cover_path'),
    createdAt: createdAt(),
  },
  (t) => [
    index('events_starts_idx').on(t.startsAt),
    check('events_one_decoration', sql`num_nonnulls(${t.avatarFrameId}, ${t.customTitleId}, ${t.rankingBarId}) <= 1`),
  ],
);

export const eventPhotos = pgTable(
  'event_photos',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('event_photos_event_idx').on(t.eventId, t.id)],
);

/** 賽事抽獎：每按一次抽獎一列，名單存當下的快照，選手改名也不影響 */
export const eventDraws = pgTable(
  'event_draws',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    winners: jsonb('winners').$type<{ userId: number; name: string; memberNo: string; teamName: string | null }[]>().notNull(),
    /** 抽獎當下可抽的人名，前台動畫輪播用 */
    pool: jsonb('pool').$type<string[]>().notNull(),
    staffId: integer('staff_id').references(() => staffAccounts.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('event_draws_event_idx').on(t.eventId, t.id)],
);

/** 團體賽的隊伍；現場組隊，只屬於這場賽事。開賽時記下代表這隊進籤表的報名 */
export const eventSquads = pgTable(
  'event_squads',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** 籤表與場次上代表這隊的報名（開賽時取隊員中最早的報名）；開賽前為 null */
    anchorEntryId: integer('anchor_entry_id'),
    /** 建隊的選手；離隊或取消報名後由最早加入的隊員接任（讀取時判定），工作人員建立的隊伍為 null */
    captainEntryId: integer('captain_entry_id'),
    /** 隊友輸入這組代碼加入隊伍 */
    joinCode: text('join_code').notNull(),
    /** 買命時整隊再報名建出的隊伍：第一次報名的那隊。籤表首輪不讓同一隊的兩次報名碰頭 */
    originSquadId: integer('origin_squad_id').references((): AnyPgColumn => eventSquads.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('event_squads_event_idx').on(t.eventId),
    uniqueIndex('event_squads_event_name_idx').on(t.eventId, t.name),
    uniqueIndex('event_squads_event_code_idx').on(t.eventId, t.joinCode),
  ],
);

export const entries = pgTable(
  'entries',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    teamId: integer('team_id').references(() => teams.id),
    /** 同一人在這場的第幾次報名（買命），從 1 起算 */
    life: integer('life').notNull().default(1),
    /** 團體賽所屬隊伍 */
    squadId: integer('squad_id').references((): AnyPgColumn => eventSquads.id, { onDelete: 'set null' }),
    status: text('status').$type<EntryStatus>().notNull(),
    reserved: boolean('reserved').notNull().default(false),
    checkedInAt: ts('checked_in_at'),
    checkedInBy: integer('checked_in_by').references(() => staffAccounts.id),
    finalRank: integer('final_rank'),
    points: integer('points'),
    cancelledAt: ts('cancelled_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('entries_event_user_life_idx').on(t.eventId, t.userId, t.life), index('entries_event_idx').on(t.eventId)],
);

export const matches = pgTable(
  'matches',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    round: integer('round').notNull(),
    slot: integer('slot').notNull(),
    stage: text('stage').$type<MatchStage>().notNull().default('main'),
    bracket: text('bracket').$type<MatchBracket>().notNull().default('main'),
    player1EntryId: integer('player1_entry_id').references(() => entries.id),
    player2EntryId: integer('player2_entry_id').references(() => entries.id),
    score1: integer('score1').notNull().default(0),
    score2: integer('score2').notNull().default(0),
    winnerEntryId: integer('winner_entry_id').references(() => entries.id),
    isBye: boolean('is_bye').notNull().default(false),
    status: text('status').$type<MatchStatus>().notNull().default('pending'),
    lockedByStaffId: integer('locked_by_staff_id').references(() => staffAccounts.id),
    lockedAt: ts('locked_at'),
    judgedByStaffId: integer('judged_by_staff_id').references(() => staffAccounts.id),
    /** 裁判第一次接手的時間；之後放棄判分也不再開放下注 */
    bettingClosedAt: ts('betting_closed_at'),
    completedAt: ts('completed_at'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('matches_position_idx').on(t.eventId, t.stage, t.bracket, t.round, t.slot)],
);

/**
 * 單場下注。點數異動都在 point_ledger（bet:<id>:stake／payout／refund）；
 * 記下下注當時的兩位選手，之後對戰組合變了就退款。
 * 三個 entry id 不設外鍵：撤回賽程後選手取消再重新報名，會刪掉舊的報名。
 */
export const matchBets = pgTable(
  'match_bets',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id),
    /** 賽程撤回後場次會刪除，下注紀錄保留 */
    matchId: integer('match_id').references(() => matches.id, { onDelete: 'set null' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    player1EntryId: integer('player1_entry_id').notNull(),
    player2EntryId: integer('player2_entry_id').notNull(),
    /** 押誰贏 */
    entryId: integer('entry_id').notNull(),
    amount: integer('amount').notNull(),
    /** 下注時鎖定的賠率，單位是百分之一倍，含本金；改版前就結算的下注是空值 */
    odds: integer('odds'),
    status: text('status').$type<BetStatus>().notNull().default('open'),
    /** 派彩或退回的點數，含本金 */
    payout: integer('payout').notNull().default(0),
    /** 本金中由獎勵點數支付的部分，退點時照原本的錢包退回 */
    bonusAmount: integer('bonus_amount').notNull().default(0),
    createdAt: createdAt(),
    settledAt: ts('settled_at'),
  },
  (t) => [
    uniqueIndex('match_bets_open_idx').on(t.matchId, t.userId).where(sql`${t.status} = 'open'`),
    index('match_bets_event_idx').on(t.eventId),
    index('match_bets_user_idx').on(t.userId, t.createdAt),
    check('match_bets_amount_positive', sql`${t.amount} > 0`),
    check('match_bets_open_has_odds', sql`${t.status} <> 'open' or ${t.odds} is not null`),
    check('match_bets_pick_in_match', sql`${t.entryId} in (${t.player1EntryId}, ${t.player2EntryId})`),
  ],
);

/** 猜前三名。押的是會員，買命時任一條命進前三名都算中；點數異動是 podium:<id>:stake／payout／refund */
export const podiumBets = pgTable(
  'podium_bets',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    /** 押哪一位會員進前三名 */
    pickUserId: integer('pick_user_id')
      .notNull()
      .references(() => users.id),
    amount: integer('amount').notNull(),
    status: text('status').$type<BetStatus>().notNull().default('open'),
    /** 派彩或退回的點數，含本金 */
    payout: integer('payout').notNull().default(0),
    /** 本金中由獎勵點數支付的部分，退點時照原本的錢包退回 */
    bonusAmount: integer('bonus_amount').notNull().default(0),
    createdAt: createdAt(),
    settledAt: ts('settled_at'),
  },
  (t) => [
    uniqueIndex('podium_bets_open_idx').on(t.eventId, t.userId, t.pickUserId).where(sql`${t.status} = 'open'`),
    index('podium_bets_user_idx').on(t.userId, t.createdAt),
    check('podium_bets_amount_positive', sql`${t.amount} > 0`),
  ],
);

/** 分組晉級（四驅車）的一組；開賽時整棵樹一次建好 */
export const heats = pgTable(
  'heats',
  {
    id: serial('id').primaryKey(),
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    round: integer('round').notNull(),
    slot: integer('slot').notNull(),
    final: boolean('final').notNull().default(false),
    /** 取前幾名晉級；決賽組為 0 */
    advance: integer('advance').notNull(),
    /** 每個位置的來源：選手或前一輪某組的第幾名 */
    seats: jsonb('seats').$type<HeatSeat[]>().notNull(),
    status: text('status').$type<MatchStatus>().notNull().default('pending'),
    lockedByStaffId: integer('locked_by_staff_id').references(() => staffAccounts.id),
    lockedAt: ts('locked_at'),
    judgedByStaffId: integer('judged_by_staff_id').references(() => staffAccounts.id),
    completedAt: ts('completed_at'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('heats_position_idx').on(t.eventId, t.round, t.slot)],
);

/** 一組裡的一個位置；選手在來源那組完賽後填入，名次在這組完賽時寫入 */
export const heatLanes = pgTable(
  'heat_lanes',
  {
    id: serial('id').primaryKey(),
    heatId: integer('heat_id')
      .notNull()
      .references(() => heats.id, { onDelete: 'cascade' }),
    lane: integer('lane').notNull(),
    entryId: integer('entry_id').references(() => entries.id),
    place: integer('place'),
  },
  (t) => [uniqueIndex('heat_lanes_lane_idx').on(t.heatId, t.lane)],
);

export const scores = pgTable(
  'scores',
  {
    id: serial('id').primaryKey(),
    matchId: integer('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    entryId: integer('entry_id')
      .notNull()
      .references(() => entries.id),
    /** 團體賽：實際得分的隊員；entryId 為代表隊伍的報名 */
    memberEntryId: integer('member_entry_id').references(() => entries.id),
    finish: text('finish').$type<FinishType>().notNull(),
    points: integer('points').notNull(),
    staffId: integer('staff_id').references(() => staffAccounts.id),
    createdAt: createdAt(),
  },
  (t) => [index('scores_match_idx').on(t.matchId)],
);

/** 成就類稱號的解鎖紀錄；寫入後不收回。職務類（艦長）不記錄，每次依現況判定 */
export const userTitles = pgTable(
  'user_titles',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    titleId: text('title_id').notNull(),
    unlockedAt: ts('unlocked_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.titleId] }), index('user_titles_title_idx').on(t.titleId)],
);

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: createdAt(),
});

export const seasonPointAdjustments = pgTable(
  'season_point_adjustments',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    teamId: integer('team_id').references(() => teams.id),
    /** 有值表示這筆是扣回該場賽事積分，同一場只能扣回一次 */
    eventId: integer('event_id').references(() => events.id, { onDelete: 'set null' }),
    /** 計入哪個遊戲的排行榜 */
    game: text('game').$type<Game>().notNull().default('beyblade'),
    delta: integer('delta').notNull(),
    reason: text('reason').notNull(),
    createdByStaffId: integer('created_by_staff_id')
      .notNull()
      .references(() => staffAccounts.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('season_point_adj_season_idx').on(t.seasonId),
    index('season_point_adj_user_idx').on(t.userId),
    index('season_point_adj_event_idx').on(t.eventId),
  ],
);

/** 戰隊公告：隊長或副隊長發布，只有隊員看得到 */
export const teamAnnouncements = pgTable(
  'team_announcements',
  {
    id: serial('id').primaryKey(),
    teamId: integer('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    authorUserId: integer('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    pinned: boolean('pinned').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('team_announcements_team_idx').on(t.teamId, sql`${t.createdAt} desc`)],
);

/** 選手申請加入戰隊，等隊長核准或拒絕；每位選手同時只有一筆，處理完就刪除 */
export const teamJoinRequests = pgTable(
  'team_join_requests',
  {
    id: serial('id').primaryKey(),
    teamId: integer('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('team_join_requests_user_idx').on(t.userId), index('team_join_requests_team_idx').on(t.teamId)],
);

/** 只計入戰隊排名，不計入任何選手的個人積分 */
export const teamPointAdjustments = pgTable(
  'team_point_adjustments',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    teamId: integer('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    /** 計入哪個遊戲的排行榜 */
    game: text('game').$type<Game>().notNull().default('beyblade'),
    delta: integer('delta').notNull(),
    reason: text('reason').notNull(),
    createdByStaffId: integer('created_by_staff_id')
      .notNull()
      .references(() => staffAccounts.id),
    createdAt: createdAt(),
  },
  (t) => [index('team_point_adj_season_idx').on(t.seasonId), index('team_point_adj_team_idx').on(t.teamId)],
);

/** 夾娃娃高手、一番賞達人等由工作人員手動給分的排行榜 */
export const boardPointAdjustments = pgTable(
  'board_point_adjustments',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    board: text('board').$type<StaffBoard>().notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    delta: integer('delta').notNull(),
    reason: text('reason').notNull(),
    createdByStaffId: integer('created_by_staff_id')
      .notNull()
      .references(() => staffAccounts.id),
    createdAt: createdAt(),
  },
  (t) => [index('board_point_adj_season_board_idx').on(t.seasonId, t.board), index('board_point_adj_user_idx').on(t.userId)],
);

/** 一番賞達人：每次抽賞登記一筆，歐洲、非洲、課長三個榜都從這裡算 */
export const ichibanDraws = pgTable(
  'ichiban_draws',
  {
    id: serial('id').primaryKey(),
    seasonId: integer('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    draws: integer('draws').notNull(),
    /** 這次消費金額（元） */
    amount: integer('amount').notNull(),
    hits: jsonb('hits').$type<IchibanHit[]>().notNull().default([]),
    note: text('note').notNull().default(''),
    createdByStaffId: integer('created_by_staff_id')
      .notNull()
      .references(() => staffAccounts.id),
    createdAt: createdAt(),
  },
  (t) => [index('ichiban_draws_season_idx').on(t.seasonId), index('ichiban_draws_user_idx').on(t.userId)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    staffId: integer('staff_id')
      .notNull()
      .references(() => staffAccounts.id),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    summary: text('summary').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index('audit_logs_created_idx').on(t.createdAt), index('audit_logs_entity_idx').on(t.entityType, t.entityId)],
);

export const missions = pgTable('missions', {
  id: serial('id').primaryKey(),
  kind: text('kind').$type<MissionKind>().notNull(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  imagePath: text('image_path'),
  points: integer('points').notNull(),
  config: jsonb('config').$type<MissionConfig>().notNull().default({ weeklyCap: null }),
  startsAt: ts('starts_at'),
  endsAt: ts('ends_at'),
  active: boolean('active').notNull().default(true),
  /** 是否顯示在選手商城的任務列表；不顯示時仍可完成 */
  listed: boolean('listed').notNull().default(true),
  /** QR 簽章的一部分；重新產生後舊的 QR 失效 */
  qrSecret: text('qr_secret').notNull(),
  createdByStaffId: integer('created_by_staff_id')
    .notNull()
    .references(() => staffAccounts.id),
  /** 刪除後保留資料列，讓點數紀錄仍對得上；刪除的任務同時停用，不會出現在後台與商城 */
  deletedAt: ts('deleted_at'),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

/** 一次性 QR 任務的每一張 QR；掃過或作廢後就不能再用 */
export const missionCodes = pgTable(
  'mission_codes',
  {
    id: serial('id').primaryKey(),
    missionId: integer('mission_id')
      .notNull()
      .references(() => missions.id),
    createdByStaffId: integer('created_by_staff_id')
      .notNull()
      .references(() => staffAccounts.id),
    createdAt: createdAt(),
    claimedByUserId: integer('claimed_by_user_id').references(() => users.id),
    claimedAt: ts('claimed_at'),
    voidedAt: ts('voided_at'),
  },
  (t) => [index('mission_codes_mission_idx').on(t.missionId, t.id)],
);

/** 組合包兌換快照：多記裝飾編號，取消時才知道要收回哪個裝飾 */
export interface RedemptionBundleSnapshot extends RedemptionBundleItem {
  avatarFrameId: string | null;
  customTitleId: string | null;
  rankingBarId: string | null;
}

/** 商品分類：停用的分類和裡面的商品不會出現在點數商城 */
export const productCategories = pgTable(
  'product_categories',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    sort: integer('sort').notNull().default(0),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('product_categories_name_idx').on(sql`lower(${t.name})`)],
);

export const products = pgTable('products', {
  avatarFrameId: text('avatar_frame_id').references(() => avatarFrames.id, { onDelete: 'restrict' }),
  customTitleId: text('custom_title_id').references(() => customTitles.id, { onDelete: 'restrict' }),
  rankingBarId: text('ranking_bar_id').references(() => rankingBars.id, { onDelete: 'restrict' }),
  id: serial('id').primaryKey(),
  /** 上架前必須設定；沒有分類的商品只能維持未上架 */
  categoryId: integer('category_id').references(() => productCategories.id, { onDelete: 'restrict' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  imagePath: text('image_path'),
  cost: integer('cost').notNull(),
  /** null 表示不限量 */
  stock: integer('stock'),
  perUserLimit: integer('per_user_limit'),
  active: boolean('active').notNull().default(false),
  /** 只供後台發送兌換券，不會出現在點數商城 */
  voucherOnly: boolean('voucher_only').notNull().default(false),
  /** 組合包內容；null 表示一般商品。組合包本身不綁裝飾，品項不能是另一個組合包 */
  bundleItems: jsonb('bundle_items').$type<BundleItemInput[]>(),
  sort: integer('sort').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  check('products_one_decoration', sql`num_nonnulls(${t.avatarFrameId}, ${t.customTitleId}, ${t.rankingBarId}) <= 1`),
  check('products_listed_needs_category', sql`NOT ${t.active} OR ${t.categoryId} IS NOT NULL`),
  index('products_category_idx').on(t.categoryId),
]);

export const redemptions = pgTable(
  'redemptions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    /** 早期後台發送的自訂品項兌換券沒有對應商品，為 null */
    productId: integer('product_id').references(() => products.id),
    productName: text('product_name').notNull(),
    cost: integer('cost').notNull(),
    status: text('status').$type<RedemptionStatus>().notNull().default('pending'),
    fulfilledAt: ts('fulfilled_at'),
    fulfilledByStaffId: integer('fulfilled_by_staff_id').references(() => staffAccounts.id),
    cancelledAt: ts('cancelled_at'),
    /** null 表示選手自己取消 */
    cancelledByStaffId: integer('cancelled_by_staff_id').references(() => staffAccounts.id),
    cancelReason: text('cancel_reason'),
    /** 後台發送的兌換券；null 表示選手用點數兌換 */
    issuedByStaffId: integer('issued_by_staff_id').references(() => staffAccounts.id),
    issueNote: text('issue_note'),
    /** 兌換組合包當下的內容快照，取消時照這份補庫存、收回裝飾 */
    bundleItems: jsonb('bundle_items').$type<RedemptionBundleSnapshot[]>(),
    /** 兌換虛擬裝飾時由獎勵點數支付的部分；實體商品一律是 0 */
    bonusCost: integer('bonus_cost').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('redemptions_user_idx').on(t.userId, sql`${t.createdAt} desc`), index('redemptions_status_idx').on(t.status, t.createdAt)],
);

/** 點數帳本：資料庫 trigger 禁止修改與刪除；每位選手各自一條 HMAC 雜湊鏈 */
export const pointLedger = pgTable(
  'point_ledger',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    delta: integer('delta').notNull(),
    balanceAfter: integer('balance_after').notNull(),
    source: text('source').$type<PointSource>().notNull(),
    /** 記在哪個錢包；balance_after 是那個錢包異動後的餘額 */
    wallet: text('wallet').$type<PointWallet>().notNull().default('shop'),
    missionId: integer('mission_id').references(() => missions.id),
    eventId: integer('event_id').references(() => events.id),
    redemptionId: integer('redemption_id').references(() => redemptions.id),
    staffId: integer('staff_id').references(() => staffAccounts.id),
    reason: text('reason').notNull().default(''),
    /** 同一件事只能入帳一次 */
    refKey: text('ref_key').notNull().unique(),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('point_ledger_user_idx').on(t.userId, t.id),
    index('point_ledger_mission_idx').on(t.missionId, t.userId, t.createdAt),
    index('point_ledger_created_idx').on(t.createdAt),
  ],
);

/** 福利：一次發點數或裝飾給一群會員；點數入帳寫在 point_ledger（ref_key 是 benefit:<id>:user:<userId>） */
export const benefitGrants = pgTable(
  'benefit_grants',
  {
    id: serial('id').primaryKey(),
    points: integer('points').notNull().default(0),
    decorationKind: text('decoration_kind').$type<DecorationKind>(),
    decorationId: text('decoration_id'),
    /** 發放當下的名稱，裝飾之後改名或刪除，紀錄仍看得懂 */
    decorationName: text('decoration_name'),
    reason: text('reason').notNull(),
    filter: jsonb('filter').$type<BenefitFilter>().notNull(),
    /** 實際查詢的期間；全部會員時是 null */
    fromAt: ts('from_at'),
    toAt: ts('to_at'),
    recipients: integer('recipients').notNull().default(0),
    decorationRecipients: integer('decoration_recipients').notNull().default(0),
    createdByStaffId: integer('created_by_staff_id')
      .notNull()
      .references(() => staffAccounts.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('benefit_grants_points', sql`${t.points} >= 0`),
    check('benefit_grants_something', sql`${t.points} > 0 OR ${t.decorationId} IS NOT NULL`),
    check('benefit_grants_decoration_kind', sql`${t.decorationKind} IS NULL OR ${t.decorationKind} in ('avatarFrame', 'customTitle', 'rankingBar')`),
  ],
);

/** 館主挑戰：勝場從 challenge_attempts 即時計算，不另存計數 */
export const challenges = pgTable(
  'challenges',
  {
    id: serial('id').primaryKey(),
    role: text('role').$type<ChallengeRole>().notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    imagePath: text('image_path'),
    startsAt: ts('starts_at'),
    endsAt: ts('ends_at'),
    active: boolean('active').notNull().default(true),
    /** 選手簡介頁是否顯示這個挑戰的成績 */
    showOnPlayer: boolean('show_on_player').notNull().default(true),
    /** 挑戰一次的報名費（元），現場收；0 表示免費 */
    entryFee: integer('entry_fee').notNull().default(0),
    /** 選手端列表的順序，由後台調整；數字小的在前 */
    sortOrder: integer('sort_order').notNull().default(0),
    createdByStaffId: integer('created_by_staff_id')
      .notNull()
      .references(() => staffAccounts.id),
    /** 刪除後保留資料列，讓已發的獎勵紀錄仍對得上 */
    deletedAt: ts('deleted_at'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [check('challenges_role', sql`${t.role} in ('gym', 'boss')`), check('challenges_entry_fee', sql`${t.entryFee} >= 0`)],
);

/** 里程碑：已經有人領過的不能改門檻和獎勵，只能停用 */
export const challengeMilestones = pgTable(
  'challenge_milestones',
  {
    id: serial('id').primaryKey(),
    challengeId: integer('challenge_id')
      .notNull()
      .references(() => challenges.id),
    wins: integer('wins').notNull(),
    points: integer('points').notNull().default(0),
    decorationKind: text('decoration_kind').$type<DecorationKind>(),
    decorationId: text('decoration_id'),
    /** 設定當下的裝飾名稱，裝飾之後刪除仍看得懂 */
    decorationName: text('decoration_name'),
    productId: integer('product_id').references(() => products.id),
    /** 達標時發的成就稱號名稱；稱號 id 是 challenge-<里程碑 id>，解鎖紀錄寫在 user_titles */
    titleName: text('title_name'),
    disabled: boolean('disabled').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('challenge_milestones_wins', sql`${t.wins} >= 1`),
    check('challenge_milestones_points', sql`${t.points} >= 0`),
    check('challenge_milestones_something', sql`${t.points} > 0 OR ${t.decorationId} IS NOT NULL OR ${t.productId} IS NOT NULL OR ${t.titleName} IS NOT NULL`),
    check('challenge_milestones_decoration_kind', sql`${t.decorationKind} IS NULL OR ${t.decorationKind} in ('avatarFrame', 'customTitle', 'rankingBar')`),
    uniqueIndex('challenge_milestones_wins_idx').on(t.challengeId, t.wins).where(sql`NOT ${t.disabled}`),
  ],
);

/** 每一次挑戰；刪除只做標記，已發的獎勵不收回 */
export const challengeAttempts = pgTable(
  'challenge_attempts',
  {
    id: serial('id').primaryKey(),
    challengeId: integer('challenge_id')
      .notNull()
      .references(() => challenges.id),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    won: boolean('won').notNull(),
    note: text('note').notNull().default(''),
    createdByStaffId: integer('created_by_staff_id')
      .notNull()
      .references(() => staffAccounts.id),
    createdAt: createdAt(),
    deletedAt: ts('deleted_at'),
    deletedByStaffId: integer('deleted_by_staff_id').references(() => staffAccounts.id),
  },
  (t) => [index('challenge_attempts_challenge_user_idx').on(t.challengeId, t.userId), index('challenge_attempts_user_idx').on(t.userId)],
);

/** 已發出的里程碑獎勵：每人每個里程碑只發一次；點數入帳 ref_key 是 challenge:<milestoneId>:user:<userId> */
export const challengeRewards = pgTable(
  'challenge_rewards',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    challengeId: integer('challenge_id')
      .notNull()
      .references(() => challenges.id),
    milestoneId: integer('milestone_id')
      .notNull()
      .references(() => challengeMilestones.id),
    /** 觸發發獎的那一筆勝場 */
    attemptId: integer('attempt_id').references(() => challengeAttempts.id),
    points: integer('points').notNull().default(0),
    decorationGranted: boolean('decoration_granted').notNull().default(false),
    redemptionId: integer('redemption_id').references(() => redemptions.id),
    /** 發出當下的一句話描述 */
    label: text('label').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('challenge_rewards_user_milestone_idx').on(t.userId, t.milestoneId), index('challenge_rewards_milestone_idx').on(t.milestoneId)],
);

/** 館主帳號：被指定的裁判也可以登記這個挑戰的勝負，但只能刪除自己剛登記的紀錄 */
export const challengeKeepers = pgTable(
  'challenge_keepers',
  {
    challengeId: integer('challenge_id')
      .notNull()
      .references(() => challenges.id),
    staffId: integer('staff_id')
      .notNull()
      .references(() => staffAccounts.id),
    createdByStaffId: integer('created_by_staff_id')
      .notNull()
      .references(() => staffAccounts.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ name: 'challenge_keepers_pk', columns: [t.challengeId, t.staffId] }), index('challenge_keepers_staff_idx').on(t.staffId)],
);

/** 簽到表的獎勵門檻：當月累計簽到天數達標就能領；已經有人領過的不能改門檻和獎勵，只能停用 */
export const stampTiers = pgTable(
  'stamp_tiers',
  {
    id: serial('id').primaryKey(),
    days: integer('days').notNull(),
    points: integer('points').notNull().default(0),
    decorationKind: text('decoration_kind').$type<DecorationKind>(),
    decorationId: text('decoration_id'),
    /** 設定當下的裝飾名稱，裝飾之後刪除仍看得懂 */
    decorationName: text('decoration_name'),
    productId: integer('product_id').references(() => products.id),
    disabled: boolean('disabled').notNull().default(false),
    createdByStaffId: integer('created_by_staff_id')
      .notNull()
      .references(() => staffAccounts.id),
    /** 只有月底前就設定好的門檻能用那個月的天數領 */
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('stamp_tiers_days', sql`${t.days} between 1 and 31`),
    check('stamp_tiers_points', sql`${t.points} >= 0`),
    check('stamp_tiers_something', sql`${t.points} > 0 OR ${t.decorationId} IS NOT NULL OR ${t.productId} IS NOT NULL`),
    check('stamp_tiers_decoration_kind', sql`${t.decorationKind} IS NULL OR ${t.decorationKind} in ('avatarFrame', 'customTitle', 'rankingBar')`),
    uniqueIndex('stamp_tiers_days_idx').on(t.days).where(sql`NOT ${t.disabled}`),
  ],
);

/** 簽到表設定，整站只有一列；startsOn 之前（台北時間）的消費不算簽到，null 代表不限 */
export const stampCardSettings = pgTable(
  'stamp_card_settings',
  {
    id: integer('id').primaryKey().default(1),
    startsOn: date('starts_on', { mode: 'string' }),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [check('stamp_card_settings_single', sql`${t.id} = 1`)],
);

/**
 * 已領取的簽到獎勵：每人每月每個門檻只領一次；點數入帳 ref_key 是 stamp:<月份>:<門檻 id>:user:<userId>。
 * 簽到本身不存表，從賽事報到、一番賞、夾娃娃機、館主挑戰的紀錄即時算出。
 */
export const stampClaims = pgTable(
  'stamp_claims',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    /** 台北時間 YYYY-MM */
    month: text('month').notNull(),
    tierId: integer('tier_id')
      .notNull()
      .references(() => stampTiers.id),
    /** 領取當下的累計簽到天數 */
    days: integer('days').notNull(),
    points: integer('points').notNull().default(0),
    decorationGranted: boolean('decoration_granted').notNull().default(false),
    redemptionId: integer('redemption_id').references(() => redemptions.id),
    /** 領取當下的一句話描述 */
    label: text('label').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('stamp_claims_user_month_tier_idx').on(t.userId, t.month, t.tierId), index('stamp_claims_tier_idx').on(t.tierId, t.month)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    body: text('body').notNull(),
    eventId: integer('event_id').references(() => events.id, { onDelete: 'set null' }),
    readAt: ts('read_at'),
    createdAt: createdAt(),
  },
  (t) => [index('notifications_user_idx').on(t.userId, sql`${t.createdAt} desc`)],
);

/** Built-in overrides and administrator-created frames. */
export const avatarFrames = pgTable('avatar_frames', {
  id: text('id').primaryKey(),
  name: text('name'),
  enabled: boolean('enabled').notNull().default(true),
  staticPath: text('static_path'),
  animatedPath: text('animated_path'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userAvatarFrames = pgTable('user_avatar_frames', {
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  frameId: text('frame_id').notNull().references(() => avatarFrames.id, { onDelete: 'cascade' }),
  grantedBy: integer('granted_by').references(() => staffAccounts.id, { onDelete: 'set null' }),
  grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.frameId] }), index('user_avatar_frames_frame_idx').on(t.frameId)]);

/** Administrator-created titles granted to specific members. */
export const customTitles = pgTable('custom_titles', {
  name: text('name').notNull().default('自訂稱號'),
  id: text('id').primaryKey(),
  enabled: boolean('enabled').notNull().default(true),
  staticPath: text('static_path').notNull(),
  animatedPath: text('animated_path'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 管理員上傳的背景版，蓋在個人排名整列上 */
export const rankingBars = pgTable('ranking_bars', {
  name: text('name').notNull().default('背景版'),
  id: text('id').primaryKey(),
  enabled: boolean('enabled').notNull().default(true),
  staticPath: text('static_path').notNull(),
  animatedPath: text('animated_path'),
  /** 賽季結束自動發放的戰隊背景版：來源賽季（賽季刪除後為 null）與名次；一般背景版兩者皆為 null */
  seasonId: integer('season_id').references((): AnyPgColumn => seasons.id, { onDelete: 'set null' }),
  teamRank: integer('team_rank'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 戰隊排行前三名的背景版；沒有資料列或沒有圖片時使用內建圖片 */
export const teamRankingBars = pgTable('team_ranking_bars', {
  rank: integer('rank').primaryKey(),
  enabled: boolean('enabled').notNull().default(true),
  staticPath: text('static_path'),
  animatedPath: text('animated_path'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userRankingBars = pgTable('user_ranking_bars', {
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  barId: text('bar_id').notNull().references(() => rankingBars.id, { onDelete: 'cascade' }),
  /** 輪播順序，小的先播；不在輪播裡為 null */
  carouselPosition: integer('carousel_position'),
  grantedBy: integer('granted_by').references(() => staffAccounts.id, { onDelete: 'set null' }),
  grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.barId] }), index('user_ranking_bars_bar_idx').on(t.barId)]);

export const userCustomTitles = pgTable('user_custom_titles', {
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  titleId: text('title_id').notNull().references(() => customTitles.id, { onDelete: 'cascade' }),
  grantedBy: integer('granted_by').references(() => staffAccounts.id, { onDelete: 'set null' }),
  grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.titleId] }), index('user_custom_titles_title_idx').on(t.titleId)]);

/** 名人堂外框：內建款式只有換圖時才有資料列，後台新增的款式一定有資料列 */
export const hallOfFameFrames = pgTable('hall_of_fame_frames', {
  id: text('id').primaryKey(),
  name: text('name'),
  staticPath: text('static_path'),
  animatedPath: text('animated_path'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 名人堂頁面設定，整站只有一列 */
export const hallOfFameSettings = pgTable('hall_of_fame_settings', {
  id: integer('id').primaryKey().default(1),
  backgroundPath: text('background_path'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [check('hall_of_fame_settings_single', sql`${t.id} = 1`)]);

/** 名人堂項目：一張紀念照片與它的前三名 */
export const hallOfFameEntries = pgTable(
  'hall_of_fame_entries',
  {
    id: serial('id').primaryKey(),
    category: text('category').$type<HallOfFameCategory>().notNull(),
    kind: text('kind').$type<HallOfFameKind>().notNull(),
    title: text('title').notNull(),
    achievedOn: date('achieved_on', { mode: 'string' }).notNull(),
    eventId: integer('event_id').references(() => events.id, { onDelete: 'set null' }),
    seasonId: integer('season_id').references(() => seasons.id, { onDelete: 'set null' }),
    /** 主照片，正方形；沒有照片時不能公開 */
    photoPath: text('photo_path'),
    /** 各名次的獨照（選填）：名次 → 檔名 */
    placementPhotos: jsonb('placement_photos').$type<Partial<Record<HallOfFamePlacement, string>>>().notNull().default({}),
    /** null 代表使用預設外框；外框不存在時也退回預設 */
    frameId: text('frame_id'),
    description: text('description').notNull().default(''),
    published: boolean('published').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('hall_of_fame_entries_list_idx').on(t.category, t.achievedOn),
    check('hall_of_fame_entries_category', sql`${t.category} in ('individual', 'team')`),
    check('hall_of_fame_entries_kind', sql`${t.kind} in ('major_event', 'season_champion', 'other')`),
  ],
);

/** 名人堂的名次：個人類別一列一位選手；戰隊類別一列一支戰隊，隊員放在 hall_of_fame_people */
export const hallOfFamePlacings = pgTable(
  'hall_of_fame_placings',
  {
    id: serial('id').primaryKey(),
    entryId: integer('entry_id')
      .notNull()
      .references(() => hallOfFameEntries.id, { onDelete: 'cascade' }),
    placement: integer('placement').$type<HallOfFamePlacement>().notNull(),
    position: integer('position').notNull(),
    teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
    /** 建立當下的隊名；戰隊刪除後仍顯示 */
    teamName: text('team_name'),
  },
  (t) => [
    index('hall_of_fame_placings_entry_idx').on(t.entryId, t.position),
    check('hall_of_fame_placings_placement', sql`${t.placement} between 1 and 3`),
  ],
);

export const hallOfFamePeople = pgTable(
  'hall_of_fame_people',
  {
    id: serial('id').primaryKey(),
    placingId: integer('placing_id')
      .notNull()
      .references(() => hallOfFamePlacings.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** 建立當下的名字；帳號刪除或不是會員時顯示這個 */
    name: text('name').notNull(),
    /** 戰隊類別：隊長與貢獻度前三名（1–3）有特殊顯示 */
    captain: boolean('captain').notNull().default(false),
    contributionRank: integer('contribution_rank'),
  },
  (t) => [index('hall_of_fame_people_placing_idx').on(t.placingId, t.position), index('hall_of_fame_people_user_idx').on(t.userId)],
);

/** 店內投屏的電視：用後台產生的網址開啟，網址裡的密鑰只存 sha256 */
export const displayScreens = pgTable(
  'display_screens',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull(),
    /** 指定固定顯示的賽事；null 表示自動挑今天的賽事 */
    pinnedEventId: integer('pinned_event_id').references(() => events.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastSeenAt: ts('last_seen_at'),
  },
  (t) => [uniqueIndex('display_screens_token_idx').on(t.tokenHash)],
);
