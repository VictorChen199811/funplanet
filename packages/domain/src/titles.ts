import { FINISH_TYPES, type EarnedTitleRef, type FinishType, type TitleCategory, type TitleTier } from '@funplanet/shared';

/** 成就類稱號只計實際參賽達這個人數、且已結算的賽事；戰隊貢獻不受限 */
export const MIN_VALID_PARTICIPANTS = 8;

export type TitleRule =
  | { kind: 'captain' }
  | { kind: 'eventsPlayed'; count: number }
  | { kind: 'eventsInMonth'; count: number }
  | { kind: 'podiums'; count: number }
  | { kind: 'placed'; rank: 1 | 2 | 3; count: number }
  | { kind: 'teamPoints'; count: number }
  | { kind: 'finishes'; finish: FinishType; count: number }
  /** 同一場用上全部得分方式的場數 */
  | { kind: 'allFinishes'; count: number }
  /** 連續幾個月（台北時間）每月至少一場 */
  | { kind: 'monthStreak'; count: number }
  /** 連續幾場有效賽事都進前三名 */
  | { kind: 'podiumStreak'; count: number }
  /** 跨過台北時間午夜才結束的有效賽事；有 rank 時只算拿到該名次的場次 */
  | { kind: 'lateNights'; count: number; rank?: 1 }
  /** 在指定賽季完成的有效賽事場數 */
  | { kind: 'seasonEvents'; seasonId: number; count: number }
  /** 賽季結束時的個人或戰隊名次；賽季結束後一次發放，不從成績判定 */
  | { kind: 'seasonRank'; seasonId: number; scope: SeasonRankScope; rank: 1 | 2 | 3 }
  /** 館主挑戰里程碑附帶的稱號；工作人員登記勝場達標時發放，不從成績判定 */
  | { kind: 'challengeMilestone'; milestoneId: number; wins: number };

export type SeasonRankScope = 'player' | 'team';

export interface TitleDef {
  /** 配戴紀錄靠 id 對應，上線後不要改 */
  id: string;
  name: string;
  category: TitleCategory;
  tier: TitleTier;
  description: string;
  rule: TitleRule;
}

export const TITLES: readonly TitleDef[] = [
  { id: 'captain', name: '艦長', category: 'team', tier: 3, description: '擔任戰隊的現任隊長。卸任後就不再顯示。', rule: { kind: 'captain' } },
  { id: 'team-points-5', name: '戰隊推進器', category: 'team', tier: 1, description: '替同一支戰隊累積 5 分戰隊積分。', rule: { kind: 'teamPoints', count: 5 } },
  { id: 'team-points-10', name: '戰隊主引擎', category: 'team', tier: 2, description: '替同一支戰隊累積 10 分戰隊積分。', rule: { kind: 'teamPoints', count: 10 } },
  { id: 'team-points-15', name: '戰隊引力核心', category: 'team', tier: 3, description: '替同一支戰隊累積 15 分戰隊積分。', rule: { kind: 'teamPoints', count: 15 } },
  { id: 'team-points-50', name: '戰隊曲速引擎', category: 'team', tier: 4, description: '替同一支戰隊累積 50 分戰隊積分。', rule: { kind: 'teamPoints', count: 50 } },
  { id: 'team-points-100', name: '戰隊躍遷核心', category: 'team', tier: 4, description: '替同一支戰隊累積 100 分戰隊積分。', rule: { kind: 'teamPoints', count: 100 } },
  { id: 'team-points-150', name: '戰隊永恆動力爐', category: 'team', tier: 5, description: '替同一支戰隊累積 150 分戰隊積分。', rule: { kind: 'teamPoints', count: 150 } },

  { id: 'events-1', name: '初次著陸', category: 'attendance', tier: 1, description: '完成第 1 場有效賽事。', rule: { kind: 'eventsPlayed', count: 1 } },
  { id: 'streak-months-3', name: '穩定軌道', category: 'attendance', tier: 2, description: '連續 3 個月，每個月都完成至少 1 場有效賽事。', rule: { kind: 'monthStreak', count: 3 } },
  { id: 'events-10', name: '道館常客', category: 'attendance', tier: 2, description: '累積完成 10 場有效賽事。', rule: { kind: 'eventsPlayed', count: 10 } },
  { id: 'events-30', name: '星球居民', category: 'attendance', tier: 3, description: '累積完成 30 場有效賽事。', rule: { kind: 'eventsPlayed', count: 30 } },
  { id: 'events-50', name: '星球原住民', category: 'attendance', tier: 4, description: '累積完成 50 場有效賽事。', rule: { kind: 'eventsPlayed', count: 50 } },
  { id: 'events-100', name: '星球之魂', category: 'attendance', tier: 5, description: '累積完成 100 場有效賽事。', rule: { kind: 'eventsPlayed', count: 100 } },
  { id: 'month-8', name: '這個月住在道館', category: 'attendance', tier: 3, description: '同一個月內完成 8 場有效賽事。', rule: { kind: 'eventsInMonth', count: 8 } },
  { id: 'month-12', name: '道館地縛靈', category: 'attendance', tier: 4, description: '同一個月內完成 12 場有效賽事。', rule: { kind: 'eventsInMonth', count: 12 } },

  { id: 'podium-1', name: '初登頒獎台', category: 'placing', tier: 1, description: '在 1 場有效賽事取得前三名。', rule: { kind: 'podiums', count: 1 } },
  { id: 'podium-5', name: '頒獎台熟面孔', category: 'placing', tier: 2, description: '在 5 場有效賽事取得前三名。', rule: { kind: 'podiums', count: 5 } },
  { id: 'podium-10', name: '頒獎台常駐', category: 'placing', tier: 3, description: '在 10 場有效賽事取得前三名。', rule: { kind: 'podiums', count: 10 } },
  { id: 'podium-20', name: '頒獎台是我家', category: 'placing', tier: 4, description: '在 20 場有效賽事取得前三名。', rule: { kind: 'podiums', count: 20 } },
  { id: 'podium-streak-2', name: '連續登台', category: 'placing', tier: 3, description: '連續 2 場有效賽事都取得前三名。', rule: { kind: 'podiumStreak', count: 2 } },
  { id: 'champion-1', name: '第一座獎盃', category: 'placing', tier: 2, description: '在有效賽事拿下第 1 次冠軍。', rule: { kind: 'placed', rank: 1, count: 1 } },
  { id: 'champion-3', name: '金牌收藏家', category: 'placing', tier: 3, description: '在有效賽事拿下 3 次冠軍。', rule: { kind: 'placed', rank: 1, count: 3 } },
  { id: 'champion-10', name: '恆星', category: 'placing', tier: 4, description: '在有效賽事拿下 10 次冠軍。', rule: { kind: 'placed', rank: 1, count: 10 } },
  { id: 'champion-25', name: '超新星', category: 'placing', tier: 5, description: '在有效賽事拿下 25 次冠軍。', rule: { kind: 'placed', rank: 1, count: 25 } },
  { id: 'runner-up-3', name: '差一步摘星', category: 'placing', tier: 2, description: '在有效賽事拿下 3 次亞軍。', rule: { kind: 'placed', rank: 2, count: 3 } },
  { id: 'runner-up-10', name: '永遠的銀月', category: 'placing', tier: 3, description: '在有效賽事拿下 10 次亞軍。', rule: { kind: 'placed', rank: 2, count: 10 } },
  { id: 'runner-up-25', name: '無冕之月', category: 'placing', tier: 4, description: '在有效賽事拿下 25 次亞軍。', rule: { kind: 'placed', rank: 2, count: 25 } },
  { id: 'third-3', name: '老銅學', category: 'placing', tier: 2, description: '在有效賽事拿下 3 次季軍。', rule: { kind: 'placed', rank: 3, count: 3 } },
  { id: 'third-10', name: '銅牆鐵壁', category: 'placing', tier: 3, description: '在有效賽事拿下 10 次季軍。', rule: { kind: 'placed', rank: 3, count: 10 } },
  { id: 'third-25', name: '青銅傳說', category: 'placing', tier: 4, description: '在有效賽事拿下 25 次季軍。', rule: { kind: 'placed', rank: 3, count: 25 } },

  { id: 'all-finishes-1', name: '全能選手', category: 'battle', tier: 2, description: '在同一場有效賽事裡，旋轉、擊飛、爆裂、極限四種得分都至少拿到 1 次。', rule: { kind: 'allFinishes', count: 1 } },
  { id: 'xtreme-10', name: '極限衝刺', category: 'battle', tier: 2, description: '在有效賽事累積 10 次極限得分。', rule: { kind: 'finishes', finish: 'xtreme', count: 10 } },
  { id: 'xtreme-25', name: '極限推進', category: 'battle', tier: 3, description: '在有效賽事累積 25 次極限得分。', rule: { kind: 'finishes', finish: 'xtreme', count: 25 } },
  { id: 'xtreme-50', name: '極限之王', category: 'battle', tier: 4, description: '在有效賽事累積 50 次極限得分。', rule: { kind: 'finishes', finish: 'xtreme', count: 50 } },
  { id: 'xtreme-100', name: '極限奇點', category: 'battle', tier: 5, description: '在有效賽事累積 100 次極限得分。', rule: { kind: 'finishes', finish: 'xtreme', count: 100 } },
  { id: 'burst-5', name: '第一次爆裂', category: 'battle', tier: 1, description: '在有效賽事累積 5 次爆裂得分。', rule: { kind: 'finishes', finish: 'burst', count: 5 } },
  { id: 'burst-20', name: '爆裂專家', category: 'battle', tier: 2, description: '在有效賽事累積 20 次爆裂得分。', rule: { kind: 'finishes', finish: 'burst', count: 20 } },
  { id: 'over-20', name: '擊飛專家', category: 'battle', tier: 2, description: '在有效賽事累積 20 次擊飛得分。', rule: { kind: 'finishes', finish: 'over', count: 20 } },
  { id: 'over-50', name: '場外送客', category: 'battle', tier: 3, description: '在有效賽事累積 50 次擊飛得分。', rule: { kind: 'finishes', finish: 'over', count: 50 } },
  { id: 'spin-20', name: '轉到最後', category: 'battle', tier: 2, description: '在有效賽事累積 20 次旋轉得分。', rule: { kind: 'finishes', finish: 'spin', count: 20 } },
  { id: 'spin-50', name: '陀螺儀', category: 'battle', tier: 3, description: '在有效賽事累積 50 次旋轉得分。', rule: { kind: 'finishes', finish: 'spin', count: 50 } },

  { id: 'night-1', name: '夜行者', category: 'night', tier: 1, description: '完成 1 場打到午夜 0 點以後才結束的有效賽事。', rule: { kind: 'lateNights', count: 1 } },
  { id: 'night-10', name: '午夜獵手', category: 'night', tier: 2, description: '累積完成 10 場打到午夜 0 點以後才結束的有效賽事。', rule: { kind: 'lateNights', count: 10 } },
  { id: 'night-30', name: '深夜瘋狗', category: 'night', tier: 3, description: '累積完成 30 場打到午夜 0 點以後才結束的有效賽事。', rule: { kind: 'lateNights', count: 30 } },
  { id: 'night-50', name: '破曉見證者', category: 'night', tier: 4, description: '累積完成 50 場打到午夜 0 點以後才結束的有效賽事。', rule: { kind: 'lateNights', count: 50 } },
  { id: 'night-champion-5', name: '永夜帝王', category: 'night', tier: 5, description: '在打到午夜 0 點以後才結束的有效賽事拿下 5 次冠軍。', rule: { kind: 'lateNights', count: 5, rank: 1 } },
];

export function findTitle(id: string): TitleDef | undefined {
  return TITLES.find((t) => t.id === id);
}

/** 賽季紀念稱號：每個賽季五級加上個人、戰隊前三名，名稱跟著賽季簡稱走；只有稱號，沒有頭像框 */
export const SEASON_TITLE_STEPS: readonly { tier: TitleTier; count: number }[] = [
  { tier: 1, count: 1 },
  { tier: 2, count: 5 },
  { tier: 3, count: 10 },
  { tier: 4, count: 20 },
  { tier: 5, count: 30 },
];

export function seasonTitleId(seasonId: number, tier: TitleTier): string {
  return `season-${seasonId}-${tier}`;
}

export function seasonRankTitleId(seasonId: number, scope: SeasonRankScope, rank: 1 | 2 | 3): string {
  return `season-${seasonId}-${scope === 'player' ? 'p' : 't'}${rank}`;
}

const SEASON_TITLE_ID = /^season-(\d+)-([1-5]|[pt][1-3])$/;

export function isSeasonTitleId(id: string): boolean {
  return SEASON_TITLE_ID.test(id);
}

const PLACE_NAMES = { 1: '冠軍', 2: '亞軍', 3: '季軍' } as const;

export function seasonTitles(season: { id: number; name: string; titleShortName?: string | null }): TitleDef[] {
  const label = season.titleShortName?.trim() || season.name;
  const levels = SEASON_TITLE_STEPS.map(({ tier, count }): TitleDef => ({
    id: seasonTitleId(season.id, tier),
    name: `${label} Lv.${tier}`,
    category: 'season',
    tier,
    description: count === 1 ? `在${season.name}完成第 1 場有效賽事。` : `在${season.name}累積完成 ${count} 場有效賽事。`,
    rule: { kind: 'seasonEvents', seasonId: season.id, count },
  }));
  const places = (scope: SeasonRankScope) =>
    ([1, 2, 3] as const).map((rank): TitleDef => ({
      id: seasonRankTitleId(season.id, scope, rank),
      name: `${label} ${scope === 'team' ? '戰隊' : ''}${PLACE_NAMES[rank]}`,
      category: 'season',
      tier: rank === 1 ? 5 : 4,
      description:
        scope === 'player'
          ? `${season.name}結束時，個人排名第 ${rank} 名。`
          : `${season.name}結束時，戰隊排名第 ${rank} 名；這季有替戰隊拿到積分的隊員取得。`,
      rule: { kind: 'seasonRank', seasonId: season.id, scope, rank },
    }));
  return [...levels, ...places('player'), ...places('team')];
}

/** 館主挑戰稱號：管理員替里程碑取名，達標時發放；只有稱號與暱稱特效，沒有頭像框 */
export function challengeTitleId(milestoneId: number): string {
  return `challenge-${milestoneId}`;
}

const CHALLENGE_TITLE_ID = /^challenge-(\d+)$/;

/** 館主挑戰稱號 id 對應的里程碑；不是館主挑戰稱號時回傳 null */
export function challengeTitleMilestoneId(id: string): number | null {
  const m = CHALLENGE_TITLE_ID.exec(id);
  return m ? Number(m[1]) : null;
}

export interface ChallengeTitleSource {
  milestoneId: number;
  titleName: string;
  wins: number;
  /** 例如「館主・星海道館」 */
  challengeLabel: string;
}

/** 館主稱號一律是四級稀有度 */
export const CHALLENGE_TITLE_TIER: TitleTier = 4;

export function challengeTitle(src: ChallengeTitleSource): TitleDef {
  return {
    id: challengeTitleId(src.milestoneId),
    name: src.titleName,
    category: 'challenge',
    tier: CHALLENGE_TITLE_TIER,
    description: `在館主挑戰「${src.challengeLabel}」累計 ${src.wins} 勝。`,
    rule: { kind: 'challengeMilestone', milestoneId: src.milestoneId, wins: src.wins },
  };
}

export function titleRef(def: TitleDef): EarnedTitleRef {
  return { id: def.id, name: def.name, category: def.category, tier: def.tier };
}

/** 一位選手在一場已結算賽事的成績；買命時取最好的名次（積分另外每條命加總） */
export interface TitleEventRecord {
  eventId: number;
  /** 賽事所屬賽季；舊資料或不屬於任何賽季時為 null */
  seasonId?: number | null;
  date: string;
  /** 這場實際上場的不重複人數 */
  participants: number;
  /** 最後一場對戰完成的時間；還沒有任何完成紀錄時為 null */
  endedAt: string | null;
  rank: number | null;
  finishes: Partial<Record<FinishType, number>>;
}

/** 計入某支戰隊的積分，來源是已結算賽事或手動調分 */
export interface TitleTeamPoints {
  teamId: number;
  date: string;
  points: number;
}

export interface TitleStats {
  captain: boolean;
  events: TitleEventRecord[];
  teamPoints: TitleTeamPoints[];
}

export interface TitleProgress {
  id: string;
  current: number;
  target: number;
  unlocked: boolean;
  unlockedAt: string | null;
}

export function titleTarget(rule: TitleRule): number {
  return rule.kind === 'captain' || rule.kind === 'seasonRank' || rule.kind === 'challengeMilestone' ? 1 : rule.count;
}

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' });

/** 台北時區的 YYYY-MM-DD */
export function taipeiDay(iso: string): string {
  return dayFmt.format(new Date(iso));
}

/** 結束時已經是開賽隔天（台北時間 0 點以後）才算打過午夜 */
export function endedPastMidnight(e: Pick<TitleEventRecord, 'date' | 'endedAt'>): boolean {
  return e.endedAt !== null && taipeiDay(e.endedAt) > taipeiDay(e.date);
}

const monthFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit' });

/** 台北時區的 YYYY-MM */
export function taipeiMonth(iso: string): string {
  return monthFmt.format(new Date(iso));
}

interface Step {
  date: string;
  amount: number;
}

/** 依時間累加；達標過一次就算解鎖，之後被扣分也不收回 */
function climb(steps: Step[], target: number): { peak: number; unlockedAt: string | null } {
  let sum = 0;
  let peak = 0;
  let unlockedAt: string | null = null;
  for (const step of [...steps].sort((a, b) => a.date.localeCompare(b.date))) {
    sum += step.amount;
    peak = Math.max(peak, sum);
    if (unlockedAt === null && sum >= target) unlockedAt = step.date;
  }
  return { peak, unlockedAt };
}

/** 依時間走過每場，條件連續成立的最長段；中斷就從 0 重來，達標過一次就算解鎖 */
function streak(events: TitleEventRecord[], target: number, hit: (e: TitleEventRecord) => boolean): { peak: number; unlockedAt: string | null } {
  let run = 0;
  let peak = 0;
  let unlockedAt: string | null = null;
  for (const e of [...events].sort((a, b) => a.date.localeCompare(b.date))) {
    run = hit(e) ? run + 1 : 0;
    peak = Math.max(peak, run);
    if (unlockedAt === null && run >= target) unlockedAt = e.date;
  }
  return { peak, unlockedAt };
}

/** 台北時間 YYYY-MM 換成連續的月序號，相鄰月份差 1 */
function monthIndex(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return y! * 12 + m! - 1;
}

/** 連續有出賽的月份數；解鎖日是達標那個月的第一場 */
function monthStreak(events: TitleEventRecord[], target: number): { peak: number; unlockedAt: string | null } {
  const firstOfMonth = new Map<number, string>();
  for (const e of [...events].sort((a, b) => a.date.localeCompare(b.date))) {
    const month = monthIndex(taipeiMonth(e.date));
    if (!firstOfMonth.has(month)) firstOfMonth.set(month, e.date);
  }
  let run = 0;
  let prev: number | null = null;
  let peak = 0;
  let unlockedAt: string | null = null;
  for (const [month, date] of [...firstOfMonth].sort((a, b) => a[0] - b[0])) {
    run = prev !== null && month === prev + 1 ? run + 1 : 1;
    prev = month;
    peak = Math.max(peak, run);
    if (unlockedAt === null && run >= target) unlockedAt = date;
  }
  return { peak, unlockedAt };
}

function earliest(results: { peak: number; unlockedAt: string | null }[]): { peak: number; unlockedAt: string | null } {
  const dates = results.map((r) => r.unlockedAt).filter((d): d is string => d !== null);
  return {
    peak: Math.max(0, ...results.map((r) => r.peak)),
    unlockedAt: dates.length > 0 ? dates.sort()[0]! : null,
  };
}

function groupBy<T>(items: T[], key: (item: T) => string | number): T[][] {
  const groups = new Map<string | number, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return [...groups.values()];
}

function evaluate(rule: TitleRule, stats: TitleStats, valid: TitleEventRecord[]): { peak: number; unlockedAt: string | null; unlocked: boolean } {
  const target = titleTarget(rule);
  const counted = (pick: (e: TitleEventRecord) => number) => climb(valid.map((e) => ({ date: e.date, amount: pick(e) })), target);
  let result: { peak: number; unlockedAt: string | null };
  switch (rule.kind) {
    case 'captain':
      return { peak: stats.captain ? 1 : 0, unlockedAt: null, unlocked: stats.captain };
    case 'seasonRank':
    case 'challengeMilestone':
      return { peak: 0, unlockedAt: null, unlocked: false };
    case 'eventsPlayed':
      result = counted(() => 1);
      break;
    case 'podiums':
      result = counted((e) => (e.rank !== null && e.rank <= 3 ? 1 : 0));
      break;
    case 'placed':
      result = counted((e) => (e.rank === rule.rank ? 1 : 0));
      break;
    case 'finishes':
      result = counted((e) => e.finishes[rule.finish] ?? 0);
      break;
    case 'allFinishes':
      result = counted((e) => (FINISH_TYPES.every((f) => (e.finishes[f] ?? 0) > 0) ? 1 : 0));
      break;
    case 'monthStreak':
      result = monthStreak(valid, target);
      break;
    case 'podiumStreak':
      result = streak(valid, target, (e) => e.rank !== null && e.rank <= 3);
      break;
    case 'lateNights':
      result = counted((e) => (endedPastMidnight(e) && (rule.rank === undefined || e.rank === rule.rank) ? 1 : 0));
      break;
    case 'seasonEvents':
      result = counted((e) => (e.seasonId === rule.seasonId ? 1 : 0));
      break;
    case 'eventsInMonth':
      result = earliest(groupBy(valid, (e) => taipeiMonth(e.date)).map((month) => climb(month.map((e) => ({ date: e.date, amount: 1 })), target)));
      break;
    case 'teamPoints':
      result = earliest(groupBy(stats.teamPoints, (p) => p.teamId).map((team) => climb(team.map((p) => ({ date: p.date, amount: p.points })), target)));
      break;
  }
  return { ...result, unlocked: result.unlockedAt !== null };
}

export function evaluateTitles(stats: TitleStats, defs: readonly TitleDef[] = TITLES): TitleProgress[] {
  const valid = stats.events.filter((e) => e.participants >= MIN_VALID_PARTICIPANTS);
  return defs.map((def) => {
    const target = titleTarget(def.rule);
    const r = evaluate(def.rule, stats, valid);
    return { id: def.id, current: Math.min(r.peak, target), target, unlocked: r.unlocked, unlockedAt: r.unlockedAt };
  });
}
