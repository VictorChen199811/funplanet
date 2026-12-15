import type { EventSummary } from '@funplanet/shared';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { EventRow } from '../components/EventRow';
import { ErrorNote, Loading } from '../components/marks';
import { api } from '../lib/api';
import { dateKey, formatDay } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { useLiveReload } from '../lib/useLiveReload';
import { CopyPreviousDayDialog } from './CopyPreviousDay';
import { useStaff } from './staff';
import styles from './admin.module.css';

type OverviewEvent = EventSummary & { liveMatches: number };

const ended = (e: EventSummary) => e.state === 'finished' || e.state === 'cancelled';

const UPCOMING_DAYS = 7;

/** 台北時區 YYYY-MM-DD 往後推幾天 */
function addDays(date: string, days: number): string {
  return dateKey(new Date(new Date(`${date}T00:00:00+08:00`).getTime() + days * 24 * 60 * 60 * 1000));
}

/** 包含這天的那一週的星期一（台北時區 YYYY-MM-DD） */
function weekStart(date: string): string {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

const monthDay = (date: string) => date.slice(5).replace('-', '/');

/** 一次列出一週七天的賽事，依日期分組；點日期切到那天的單日檢視 */
function Week({ date, onPickDay }: { date: string; onPickDay: (day: string) => void }) {
  const all = useResource<EventSummary[]>('/staff/events', { pollMs: 30000 });
  useLiveReload(all.reload);
  const start = weekStart(date);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const byDay = new Map<string, EventSummary[]>(days.map((d) => [d, []]));
  for (const e of all.data ?? []) byDay.get(dateKey(e.startsAt))?.push(e);
  for (const list of byDay.values()) list.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const today = dateKey();

  if (all.loading && !all.data) return <Loading label="正在載入這週的賽事" />;
  if (all.error) return <ErrorNote message={all.error} onRetry={all.reload} />;
  return (
    <section className="section">
      {days.map((day) => {
        const list = byDay.get(day)!;
        return (
          <div key={day} className={styles.upcomingDay}>
            <h2 className={`${styles.upcomingDayTitle} ${day === today ? styles.weekToday : ''}`}>
              <button type="button" className="btn-link" onClick={() => onPickDay(day)}>
                {formatDay(`${day}T12:00:00+08:00`)}
              </button>
              {/* 沒有賽事的日子只佔標題一行，手機上不用捲過一堆空白 */}
              <span className="muted">・{list.length > 0 ? `${list.length} 場` : '沒有賽事'}</span>
            </h2>
            {list.length > 0 && (
              <ul>
                {[...list].sort((a, b) => Number(ended(a)) - Number(ended(b))).map((e) => (
                  <EventRow key={e.id} dense event={e} href={`/admin/events/${e.id}`} extra={<span>已報到 {e.checkedIn}</span>} />
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** 選的那天沒有賽事時，列出接下來幾天的賽事，不必一天一天換日期找 */
function Upcoming({ date }: { date: string }) {
  const all = useResource<EventSummary[]>('/staff/events');
  const last = addDays(date, UPCOMING_DAYS);
  const days = new Map<string, EventSummary[]>();
  for (const e of all.data ?? []) {
    const key = dateKey(e.startsAt);
    if (key <= date || key > last || ended(e)) continue;
    days.set(key, [...(days.get(key) ?? []), e]);
  }
  if (all.loading && !all.data) return <Loading label="正在載入接下來的賽事" />;
  if (all.error) return <ErrorNote message={all.error} onRetry={all.reload} />;
  return (
    <section className="section">
      <h2 className="section-title">接下來 {UPCOMING_DAYS} 天</h2>
      {days.size === 0 ? (
        <p className="muted">接下來 {UPCOMING_DAYS} 天也沒有賽事。</p>
      ) : (
        [...days].map(([day, list]) => (
          <div key={day} className={styles.upcomingDay}>
            <h3 className={styles.upcomingDayTitle}>{formatDay(list[0]!.startsAt)}</h3>
            <ul>
              {list.map((e) => (
                <EventRow key={e.id} event={e} href={`/admin/events/${e.id}`} />
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}

function Announcement({ date }: { date: string }) {
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const load = useAction(() => api<{ text: string }>(`/staff/announcement?date=${date}`));

  const copy = async () => {
    const res = await load.run();
    if (!res) return;
    setText(res.text);
    try {
      await navigator.clipboard.writeText(res.text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="stack">
      <div className="cluster">
        <button type="button" className="btn btn-outline btn-small" disabled={load.pending} onClick={copy}>
          複製今日公告
        </button>
        {copied && <span role="status">已複製，可以貼到 LINE 群組</span>}
      </div>
      {load.error && <ErrorNote message={load.error} />}
      {text !== null && <textarea className={`textarea ${styles.announcement}`} readOnly value={text} aria-label="今日公告內容" onFocus={(e) => e.target.select()} />}
    </div>
  );
}

export function Overview() {
  const { can } = useStaff();
  const [params, setParams] = useSearchParams();
  const [copying, setCopying] = useState(false);
  // 檢視方式與日期放在網址上，從賽事頁按返回時會回到原本看的那一週或那一天
  const view = params.get('view') === 'week' ? 'week' : 'day';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date')! : dateKey();
  const go = (next: { view?: 'day' | 'week'; date?: string }) => {
    const nextView = next.view ?? view;
    const nextDate = next.date ?? date;
    const search = new URLSearchParams();
    if (nextView === 'week') search.set('view', 'week');
    if (nextDate !== dateKey()) search.set('date', nextDate);
    setParams(search, { replace: true });
  };
  const data = useResource<{ date: string; events: OverviewEvent[] }>(view === 'day' ? `/staff/overview?date=${date}` : null, { pollMs: 15000 });
  // 報到人數與賽事狀態即時更新；週檢視由 Week 自己連線，這裡不重複連
  useLiveReload(data.reload, view === 'day');
  // 已結束（含已取消）的賽事排到最後，其餘維持原本順序
  const list = [...(data.data?.events ?? [])].sort((a, b) => Number(ended(a)) - Number(ended(b)));
  const start = weekStart(date);
  const thisWeek = start === weekStart(dateKey());

  return (
    <div className="page-wide">
      <h1 className="page-title">{view === 'week' ? '一週賽事' : '今日賽事'}</h1>
      <div className="tabs" role="tablist" aria-label="檢視方式">
        <button type="button" role="tab" className="tab" aria-selected={view === 'day'} onClick={() => go({ view: 'day' })}>
          單日
        </button>
        <button type="button" role="tab" className="tab" aria-selected={view === 'week'} onClick={() => go({ view: 'week' })}>
          一週
        </button>
      </div>
      <div className={styles.toolbar}>
        {view === 'day' ? (
          <>
            <label className="field">
              <span className="field-label">日期</span>
              <input className="input" type="date" value={date} required onChange={(e) => e.target.value && go({ date: e.target.value })} />
            </label>
            {date !== dateKey() && (
              <button type="button" className="btn btn-outline btn-small" onClick={() => go({ date: dateKey() })}>
                回到今天
              </button>
            )}
          </>
        ) : (
          <>
            <div className={styles.weekNav}>
              <button type="button" className="btn btn-outline btn-small" aria-label="上一週" onClick={() => go({ date: addDays(start, -7) })}>
                ‹ 上一週
              </button>
              <strong className={styles.weekRange}>
                {monthDay(start)}–{monthDay(addDays(start, 6))}
              </strong>
              <button type="button" className="btn btn-outline btn-small" aria-label="下一週" onClick={() => go({ date: addDays(start, 7) })}>
                下一週 ›
              </button>
            </div>
            {!thisWeek && (
              <button type="button" className="btn btn-outline btn-small" onClick={() => go({ date: dateKey() })}>
                回到本週
              </button>
            )}
          </>
        )}
        {can('staff') && (
          <div className={styles.overviewActions}>
            <Link className="btn" to="/admin/events/new">
              建立賽事
            </Link>
            <button type="button" className="btn btn-outline" onClick={() => setCopying(true)}>
              複製前一天
            </button>
          </div>
        )}
      </div>
      {can('staff') && (
        <CopyPreviousDayDialog
          open={copying}
          date={date}
          onClose={() => setCopying(false)}
          onDone={(target) => {
            setCopying(false);
            // 跳到目標日期的單日檢視，馬上看得到剛建立的賽事
            go({ view: 'day', date: target });
            void data.reload();
          }}
        />
      )}

      {view === 'week' ? (
        <Week date={date} onPickDay={(day) => go({ view: 'day', date: day })} />
      ) : (
        <>
          {data.loading && !data.data && <Loading />}
          {data.error && <ErrorNote message={data.error} onRetry={data.reload} />}

          <section className="section">
            {data.data && list.length === 0 ? (
              <div className="stack">
                <p className="muted">
                  {can('staff')
                    ? '這天還沒有排賽事。可以用上方的「建立賽事」新增，或「複製前一天」沿用前一天的賽程。'
                    : '這天沒有排賽事。需要開賽的話，請找工作人員建立。'}
                </p>
                <div className="cluster">
                  <button type="button" className="btn btn-outline" onClick={() => go({ view: 'week', date })}>
                    看這一週的賽事
                  </button>
                </div>
              </div>
            ) : (
              <ul>
                {list.map((e) => (
                  <EventRow
                    key={e.id}
                    dense
                    event={e}
                    href={`/admin/events/${e.id}`}
                    extra={
                      <>
                        <span>已報到 {e.checkedIn}</span>
                        {e.liveMatches > 0 && <span>{e.liveMatches} 場判分中</span>}
                      </>
                    }
                  />
                ))}
              </ul>
            )}
            {/* 公告是把當天賽事整理成文字，沒有賽事時沒有東西可以複製 */}
            {can('staff') && list.length > 0 && <Announcement date={date} />}
          </section>
          {data.data && list.length === 0 && <Upcoming date={date} />}
        </>
      )}
    </div>
  );
}
