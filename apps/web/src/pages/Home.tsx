import type { EventState, EventSummary } from '@funplanet/shared';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { EventRow } from '../components/EventRow';
import { LiveStage } from '../components/LiveCourt';
import { ErrorNote, Loading } from '../components/marks';
import { useApp } from '../lib/app';
import { dateKey, formatDay } from '../lib/format';
import { useResource } from '../lib/hooks';
import styles from './Home.module.css';

const FILTERS: { id: string; label: string; states: EventState[] | null }[] = [
  { id: 'all', label: '全部', states: null },
  { id: 'open', label: '報名中', states: ['registration'] },
  { id: 'live', label: '進行中', states: ['check_in', 'running'] },
  { id: 'ended', label: '已結束', states: ['finished', 'cancelled'] },
];

function groupByDay(list: EventSummary[]) {
  const groups = new Map<string, EventSummary[]>();
  for (const e of list) {
    const key = dateKey(e.startsAt);
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return [...groups.entries()];
}

export function HomePage() {
  const { config, member } = useApp();
  const [filter, setFilter] = useState('all');
  const events = useResource<EventSummary[]>('/dojo/events', { pollMs: 30000 });
  const season = config.seasons.find((s) => s.id === config.currentSeasonId);

  const { running, upcoming, past } = useMemo(() => {
    const states = FILTERS.find((f) => f.id === filter)?.states;
    const list = (events.data ?? []).filter((e) => !states || states.includes(e.state));
    const today = dateKey();
    const live = list.filter((e) => e.state === 'running');
    return {
      running: filter === 'ended' ? [] : live,
      upcoming: groupByDay(list.filter((e) => dateKey(e.startsAt) >= today && e.state !== 'finished' && e.state !== 'running')),
      past: groupByDay(
        list.filter((e) => dateKey(e.startsAt) < today || e.state === 'finished').sort((a, b) => b.startsAt.localeCompare(a.startsAt)),
      ),
    };
  }, [events.data, filter]);

  const empty = running.length === 0 && upcoming.length === 0 && past.length === 0;

  return (
    <div className="page">
      <h1 className="page-title">賽事</h1>
      <p className={styles.lede}>
        {season ? `${season.name}進行中。` : ''}登入後即可報名；比賽當天到現場出示報到碼。
        {!member && (
          <>
            {' '}
            <Link to="/account">登入或加入</Link>
          </>
        )}
      </p>

      <div className="tabs" role="tablist" aria-label="依狀態篩選">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" role="tab" className="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)}>
            {f.label}
          </button>
        ))}
      </div>

      {events.loading && !events.data && <Loading label="正在載入賽事" />}
      {events.error && <ErrorNote message={events.error} onRetry={events.reload} />}

      {running.length > 0 && <LiveStage events={running} />}

      {events.data && empty && (
        <div className={styles.empty}>
          <p>目前沒有{filter === 'all' ? '' : FILTERS.find((f) => f.id === filter)?.label}的賽事。</p>
          {filter !== 'all' && (
            <button type="button" className="btn-link" onClick={() => setFilter('all')}>
              查看全部賽事
            </button>
          )}
        </div>
      )}

      {upcoming.map(([day, list]) => (
        <section key={day} className={styles.day} aria-label={formatDay(list[0]!.startsAt)}>
          <h2 className={styles.dayTitle}>{formatDay(list[0]!.startsAt)}</h2>
          <ul>
            {list.map((e) => (
              <EventRow key={e.id} event={e} />
            ))}
          </ul>
        </section>
      ))}

      {past.length > 0 && (
        <section className={styles.past}>
          <h2 className={styles.pastTitle}>已結束</h2>
          {past.map(([day, list]) => (
            <div key={day} className={styles.day}>
              <h3 className={styles.dayTitle}>{formatDay(list[0]!.startsAt)}</h3>
              <ul>
                {list.map((e) => (
                  <EventRow key={e.id} event={e} />
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
