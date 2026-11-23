import type { EventSummary } from '@funplanet/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { EventRow } from '../components/EventRow';
import { ErrorNote, Loading } from '../components/marks';
import { api } from '../lib/api';
import { dateKey, formatDay } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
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
  const [date, setDate] = useState(() => dateKey());
  const [copying, setCopying] = useState(false);
  const data = useResource<{ date: string; events: OverviewEvent[] }>(`/staff/overview?date=${date}`, { pollMs: 15000 });
  // 已結束（含已取消）的賽事排到最後，其餘維持原本順序
  const list = [...(data.data?.events ?? [])].sort((a, b) => Number(ended(a)) - Number(ended(b)));

  return (
    <div className="page-wide">
      <h1 className="page-title">今日賽事</h1>
      <div className={styles.toolbar}>
        <label className="field">
          <span className="field-label">日期</span>
          <input className="input" type="date" value={date} required onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
        {date !== dateKey() && (
          <button type="button" className="btn-link" onClick={() => setDate(dateKey())}>
            回到今天
          </button>
        )}
        {can('staff') && (
          <>
            <Link className="btn" to="/admin/events/new">
              建立賽事
            </Link>
            <button type="button" className="btn btn-outline" onClick={() => setCopying(true)}>
              複製前一天
            </button>
          </>
        )}
      </div>
      {can('staff') && (
        <CopyPreviousDayDialog
          open={copying}
          date={date}
          onClose={() => setCopying(false)}
          onDone={(target) => {
            setCopying(false);
            setDate(target);
            void data.reload();
          }}
        />
      )}

      {data.loading && !data.data && <Loading />}
      {data.error && <ErrorNote message={data.error} onRetry={data.reload} />}

      <section className="section">
        {data.data && list.length === 0 ? (
          <p className="muted">這天沒有賽事。</p>
        ) : (
          <ul>
            {list.map((e) => (
              <EventRow
                key={e.id}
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
    </div>
  );
}
