const TZ = 'Asia/Taipei';

const timeFmt = new Intl.DateTimeFormat('zh-TW', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const dateKeyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ });
const weekdayFmt = new Intl.DateTimeFormat('zh-TW', { timeZone: TZ, weekday: 'short' });
const monthDayFmt = new Intl.DateTimeFormat('zh-TW', { timeZone: TZ, month: 'numeric', day: 'numeric' });
const fullDateFmt = new Intl.DateTimeFormat('zh-TW', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric' });

export const formatTime = (iso: string) => timeFmt.format(new Date(iso));

/** 台北時區的 YYYY-MM-DD */
export const dateKey = (d: Date | string = new Date()) => dateKeyFmt.format(typeof d === 'string' ? new Date(d) : d);

export function formatDay(iso: string): string {
  const key = dateKey(iso);
  const today = dateKey();
  const tomorrow = dateKey(new Date(Date.now() + 86400000));
  const yesterday = dateKey(new Date(Date.now() - 86400000));
  const md = monthDayFmt.format(new Date(iso));
  const wd = weekdayFmt.format(new Date(iso));
  if (key === today) return `今天 ${md}（${wd.replace('週', '')}）`;
  if (key === tomorrow) return `明天 ${md}（${wd.replace('週', '')}）`;
  if (key === yesterday) return `昨天 ${md}（${wd.replace('週', '')}）`;
  return `${md}（${wd.replace('週', '')}）`;
}

export const formatDate = (iso: string) => fullDateFmt.format(new Date(iso));
export const formatDateTime = (iso: string) => `${fullDateFmt.format(new Date(iso))} ${timeFmt.format(new Date(iso))}`;

export const formatPoints = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('zh-TW')}`;
export const formatMonthDay = (iso: string) => monthDayFmt.format(new Date(iso));

export function formatFee(fee: number): string {
  return fee === 0 ? '免費' : `NT$ ${fee.toLocaleString('zh-TW')}`;
}

/** datetime-local 輸入框用的台北時間字串 */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour') === '24' ? '00' : get('hour')}:${get('minute')}`;
}

export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  return new Date(`${value}:00+08:00`).toISOString();
}
