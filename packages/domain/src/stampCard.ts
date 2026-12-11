/** 簽到表的規則：無 I/O，方便單元測試。日期一律以台北時間計 */

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const pad = (n: number) => String(n).padStart(2, '0');

/** 這個時間點的台北日期 YYYY-MM-DD */
export function stampDate(at: Date): string {
  const local = new Date(at.getTime() + TAIPEI_OFFSET_MS);
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`;
}

/** 這個時間點的台北月份 YYYY-MM */
export function stampMonth(at: Date): string {
  return stampDate(at).slice(0, 7);
}

export interface StampMonthWindow {
  /** 當月 1 日 00:00（台北） */
  from: Date;
  /** 次月 1 日 00:00（台北），不含 */
  to: Date;
}

/** YYYY-MM 那個月的範圍；格式不對或不是真的月份時回傳 null */
export function stampMonthWindow(month: string): StampMonthWindow | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const [y, mo] = [Number(m[1]), Number(m[2])];
  if (mo < 1 || mo > 12) return null;
  return { from: new Date(Date.UTC(y, mo - 1, 1) - TAIPEI_OFFSET_MS), to: new Date(Date.UTC(y, mo, 1) - TAIPEI_OFFSET_MS) };
}

/** 往前或往後幾個月 */
export function shiftStampMonth(month: string, delta: number): string {
  const [y, mo] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, mo - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/**
 * 這個月的獎勵可以領到什麼時候（不含）：本月領到月底；上個月在次月前 graceDays 天內還能補領。
 * 其他月份（更早的、還沒到的）回傳 null。
 */
export function stampClaimDeadline(month: string, now: Date, graceDays: number): Date | null {
  const w = stampMonthWindow(month);
  if (!w || now < w.from) return null;
  const until = new Date(w.to.getTime() + graceDays * DAY_MS);
  return now < until ? until : null;
}

export interface StampTierRule {
  id: number;
  days: number;
  disabled?: boolean;
  createdAt: Date;
}

/**
 * 這個月適用的門檻：啟用中，而且是月底前就設定好的。
 * 次月才新增的門檻不能拿上個月的天數補領，避免同一份簽到領到兩個月的獎。
 */
export function tiersForMonth<T extends StampTierRule>(tiers: readonly T[], month: string): T[] {
  const w = stampMonthWindow(month);
  if (!w) return [];
  return tiers.filter((t) => !t.disabled && t.createdAt < w.to).sort((a, b) => a.days - b.days || a.id - b.id);
}

/** YYYY-MM-DD 那天 00:00（台北）；格式不對時回傳 null */
export function stampDayStart(date: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - TAIPEI_OFFSET_MS);
  return stampDate(at) === date ? at : null;
}

/**
 * 扣掉開始日期之前的部分：開始日期落在這個月中間時從那天算起；
 * 整個月都在開始日期之前時回傳 null（這個月不算簽到、也沒有獎勵）。startsOn 為 null 代表不限。
 */
export function stampActiveWindow(w: StampMonthWindow, startsOn: string | null): StampMonthWindow | null {
  const start = startsOn ? stampDayStart(startsOn) : null;
  if (!start || start <= w.from) return w;
  return start < w.to ? { from: start, to: w.to } : null;
}

/** 這個時間點簽到表是否已經開始 */
export function stampStarted(now: Date, startsOn: string | null): boolean {
  return startsOn === null || startsOn <= stampDate(now);
}
