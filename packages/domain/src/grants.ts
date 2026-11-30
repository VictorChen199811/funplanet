import type { PointGrantRange } from '@funplanet/shared';
import { taipeiWeekStart } from './missions.js';

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface GrantWindow {
  from: Date | null;
  to: Date | null;
}

/** 台北時間 YYYY-MM-DD 當天 00:00；格式不對或不是真的日期時回傳 null */
export function taipeiDayStart(date: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const utc = Date.UTC(y, mo - 1, d);
  const check = new Date(utc);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return new Date(utc - TAIPEI_OFFSET_MS);
}

/**
 * 普發的查詢期間 [from, to)，以台北時間計：
 * 過去一個月是上個月的同一時刻（沒有那一天就取月底）到現在；過去七天是 7×24 小時；本週從週一 00:00 起；特定日期是那一整天。
 * 全部會員不限期間，回傳 null。
 */
export function pointGrantWindow(range: PointGrantRange, date: string | null, now: Date): GrantWindow | null {
  switch (range) {
    case 'all':
      return { from: null, to: null };
    case 'last_7_days':
      return { from: new Date(now.getTime() - 7 * DAY_MS), to: now };
    case 'this_week':
      return { from: taipeiWeekStart(now), to: now };
    case 'last_month': {
      const local = new Date(now.getTime() + TAIPEI_OFFSET_MS);
      const y = local.getUTCFullYear();
      const mo = local.getUTCMonth() - 1;
      const lastDay = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
      const from = Date.UTC(y, mo, Math.min(local.getUTCDate(), lastDay), local.getUTCHours(), local.getUTCMinutes(), local.getUTCSeconds(), local.getUTCMilliseconds());
      return { from: new Date(from - TAIPEI_OFFSET_MS), to: now };
    }
    case 'day': {
      const start = date ? taipeiDayStart(date) : null;
      return start ? { from: start, to: new Date(start.getTime() + DAY_MS) } : null;
    }
  }
}
