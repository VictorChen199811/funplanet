import type { EarnedTitleRef, FinishType, TitleCategory, TitleTier } from '@funplanet/shared';

/** 成就類稱號只計實際參賽達這個人數、且已結算的賽事；戰隊貢獻不受限 */
export const MIN_VALID_PARTICIPANTS = 8;

export type TitleRule =
  | { kind: 'captain' }
  | { kind: 'eventsPlayed'; count: number }
  | { kind: 'eventsInMonth'; count: number }
  | { kind: 'podiums'; count: number }
  | { kind: 'placed'; rank: 1 | 2 | 3; count: number }
  | { kind: 'teamPoints'; count: number }
  | { kind: 'finishes'; finish: FinishType; count: number };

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

  { id: 'events-1', name: '初次著陸', category: 'attendance', tier: 1, description: '完成第 1 場有效賽事。', rule: { kind: 'eventsPlayed', count: 1 } },
  { id: 'events-10', name: '道館常客', category: 'attendance', tier: 2, description: '累積完成 10 場有效賽事。', rule: { kind: 'eventsPlayed', count: 10 } },
  { id: 'events-30', name: '星球居民', category: 'attendance', tier: 3, description: '累積完成 30 場有效賽事。', rule: { kind: 'eventsPlayed', count: 30 } },
  { id: 'events-50', name: '星球原住民', category: 'attendance', tier: 4, description: '累積完成 50 場有效賽事。', rule: { kind: 'eventsPlayed', count: 50 } },
  { id: 'month-8', name: '這個月住在道館', category: 'attendance', tier: 3, description: '同一個月內完成 8 場有效賽事。', rule: { kind: 'eventsInMonth', count: 8 } },

  { id: 'podium-1', name: '初登頒獎台', category: 'placing', tier: 1, description: '在 1 場有效賽事取得前三名。', rule: { kind: 'podiums', count: 1 } },
  { id: 'podium-5', name: '頒獎台熟面孔', category: 'placing', tier: 2, description: '在 5 場有效賽事取得前三名。', rule: { kind: 'podiums', count: 5 } },
  { id: 'podium-10', name: '頒獎台常駐', category: 'placing', tier: 3, description: '在 10 場有效賽事取得前三名。', rule: { kind: 'podiums', count: 10 } },
  { id: 'podium-20', name: '頒獎台是我家', category: 'placing', tier: 4, description: '在 20 場有效賽事取得前三名。', rule: { kind: 'podiums', count: 20 } },
  { id: 'champion-1', name: '第一座獎盃', category: 'placing', tier: 2, description: '在有效賽事拿下第 1 次冠軍。', rule: { kind: 'placed', rank: 1, count: 1 } },
  { id: 'champion-3', name: '金牌收藏家', category: 'placing', tier: 3, description: '在有效賽事拿下 3 次冠軍。', rule: { kind: 'placed', rank: 1, count: 3 } },
  { id: 'champion-10', name: '恆星', category: 'placing', tier: 4, description: '在有效賽事拿下 10 次冠軍。', rule: { kind: 'placed', rank: 1, count: 10 } },
  { id: 'runner-up-3', name: '差一步摘星', category: 'placing', tier: 2, description: '在有效賽事拿下 3 次亞軍。', rule: { kind: 'placed', rank: 2, count: 3 } },
  { id: 'third-3', name: '老銅學', category: 'placing', tier: 2, description: '在有效賽事拿下 3 次季軍。', rule: { kind: 'placed', rank: 3, count: 3 } },

  { id: 'xtreme-10', name: '極限衝刺', category: 'battle', tier: 2, description: '在有效賽事累積 10 次極限得分。', rule: { kind: 'finishes', finish: 'xtreme', count: 10 } },
  { id: 'xtreme-50', name: '極限之王', category: 'battle', tier: 4, description: '在有效賽事累積 50 次極限得分。', rule: { kind: 'finishes', finish: 'xtreme', count: 50 } },
  { id: 'burst-20', name: '爆裂專家', category: 'battle', tier: 2, description: '在有效賽事累積 20 次爆裂得分。', rule: { kind: 'finishes', finish: 'burst', count: 20 } },
  { id: 'over-20', name: '擊飛專家', category: 'battle', tier: 2, description: '在有效賽事累積 20 次擊飛得分。', rule: { kind: 'finishes', finish: 'over', count: 20 } },
  { id: 'spin-20', name: '轉到最後', category: 'battle', tier: 2, description: '在有效賽事累積 20 次旋轉得分。', rule: { kind: 'finishes', finish: 'spin', count: 20 } },
];

export function findTitle(id: string): TitleDef | undefined {
  return TITLES.find((t) => t.id === id);
}

export function titleRef(def: TitleDef): EarnedTitleRef {
  return { id: def.id, name: def.name, category: def.category, tier: def.tier };
}

/** 一位選手在一場已結算賽事的成績；買命時取最好的名次（積分另外每條命加總） */
export interface TitleEventRecord {
  eventId: number;
  date: string;
  /** 這場實際上場的不重複人數 */
  participants: number;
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
  return rule.kind === 'captain' ? 1 : rule.count;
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
