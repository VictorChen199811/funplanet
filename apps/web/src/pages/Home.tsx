import { GAME_LABELS, visibleGames, type EventState, type EventSummary, type Game, type Member } from '@funplanet/shared';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router';
import { PlanetScene } from '../components/PlanetScene';
import { PassHero, PassSectionHead, passTheme } from '../components/PlayerPass';
import { EventRow } from '../components/EventRow';
import { GameTabs } from '../components/GameTabs';
import { SeasonSelect } from '../components/SeasonSelect';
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

function CheckInPass({ member, onClose }: { member: Member; onClose: () => void }) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const node = dialogRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    node?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = [...node.querySelectorAll<HTMLElement>('button')];
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, []);

  return createPortal(
    <div className={styles.backdrop} data-cosmos="" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className={styles.pass}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id={titleId} className={styles.passTitle}>
          我的報到碼
        </h2>
        <img className={styles.qr} src="/api/members/me/qr" alt={`${member.displayName} 的報到碼`} width={240} height={240} />
        <p className={styles.passName}>{member.displayName}</p>
        <p className="num">選手編號 {member.memberNo}</p>
        <p className={styles.passHint}>比賽當天到櫃台出示這張碼，截圖也可以使用。</p>
        <button type="button" className="btn" onClick={onClose}>
          關閉
        </button>
      </div>
    </div>,
    document.body,
  );
}

export function HomePage() {
  const { config, member, memberLoading } = useApp();
  const [filter, setFilter] = useState('all');
  const [game, setGame] = useState<Game | 'all'>('all');
  const games = visibleGames(config.hiddenGames ?? []);
  const [passOpen, setPassOpen] = useState(false);
  const [search, setSearch] = useSearchParams();
  // 賽季放在網址上，可以回頭看上個賽季的賽事；沒指定時是本賽季
  const askedSeason = Number(search.get('season'));
  const seasonId = config.seasons.some((s) => s.id === askedSeason) ? askedSeason : config.currentSeasonId;
  const setSeasonId = (next: number) =>
    setSearch(
      (current) => {
        const params = new URLSearchParams(current);
        if (next === config.currentSeasonId) params.delete('season');
        else params.set('season', String(next));
        return params;
      },
      { replace: true },
    );
  const isCurrent = seasonId === config.currentSeasonId;
  const events = useResource<EventSummary[]>(isCurrent || !seasonId ? '/dojo/events' : `/dojo/events?season=${seasonId}`, { pollMs: 30000 });
  const season = config.seasons.find((s) => s.id === seasonId);

  const { running, upcoming, past } = useMemo(() => {
    const states = FILTERS.find((f) => f.id === filter)?.states;
    const list = (events.data ?? []).filter((e) => (!states || states.includes(e.state)) && (game === 'all' || e.game === game));
    const today = dateKey();
    const ended = (e: EventSummary) => e.state === 'finished' || e.state === 'cancelled';
    const live = list.filter((e) => e.state === 'running');
    const showPast = filter === 'all' || filter === 'ended';
    return {
      running: filter === 'ended' ? [] : live,
      upcoming: groupByDay(list.filter((e) => dateKey(e.startsAt) >= today && !ended(e) && e.state !== 'running')),
      past: showPast
        ? groupByDay(
            list.filter((e) => dateKey(e.startsAt) < today || ended(e)).sort((a, b) => b.startsAt.localeCompare(a.startsAt)),
          )
        : [],
    };
  }, [events.data, filter, game]);

  const empty = running.length === 0 && upcoming.length === 0 && past.length === 0;

  return (
    <div className={`${styles.home} ${passTheme}`} data-m1="">
      <section className={`page ${styles.banner}`}>
        {season && (
          <div className={styles.planet}>
            <PlanetScene />
          </div>
        )}
        <PassHero
          eyebrow={season ? `FUNPLANET · ${season.name} · ${isCurrent ? '進行中' : Date.parse(season.startsAt) > Date.now() ? '尚未開始' : '已結束'}` : 'FUNPLANET · 賽事'}
          word="Season"
          punch="Event."
          label="賽事"
        />
        {member ? (
          <button type="button" className={`btn ${styles.passButton}`} onClick={() => setPassOpen(true)}>
            我的報到碼
          </button>
        ) : (
          !memberLoading && (
            <p className={styles.lede}>
              登入後即可報名；比賽當天到現場出示報到碼。 <Link to="/account">登入或加入</Link>
            </p>
          )
        )}
      </section>
      {member && passOpen && <CheckInPass member={member} onClose={() => setPassOpen(false)} />}

      <div className={`page ${styles.events}`}>
        <div className={styles.seasonPick}>
          <SeasonSelect seasons={config.seasons} value={seasonId} onChange={setSeasonId} />
        </div>
        {/* 桌面：遊戲與狀態兩組頁籤合成一列，左右各一組 */}
        <div className={styles.filterBar}>
          <GameTabs value={game} onChange={setGame} includeAll games={games} />
          <div className={`tabs ${styles.statusTabs}`} role="tablist" aria-label="依狀態篩選">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" role="tab" className="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {events.loading && !events.data && <Loading label="正在載入賽事" />}
        {events.error && <ErrorNote message={events.error} onRetry={events.reload} />}

        {running.length > 0 && <LiveStage events={running} />}

        {events.data && empty && (
          <div className={styles.empty}>
            <p>目前沒有{filter === 'all' ? '' : FILTERS.find((f) => f.id === filter)?.label}的{game === 'all' ? '' : GAME_LABELS[game]}賽事。</p>
            {(filter !== 'all' || game !== 'all') && (
              <button type="button" className="btn-link" onClick={() => { setFilter('all'); setGame('all'); }}>
                查看全部賽事
              </button>
            )}
          </div>
        )}

        {upcoming.length > 0 && (
          <section className={styles.upcoming}>
            <PassSectionHead en="Upcoming" zh="即將開始" />
            {upcoming.map(([day, list]) => (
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

        {past.length > 0 && (
          <section className={styles.past}>
            <PassSectionHead en="Results" zh="已結束" />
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
    </div>
  );
}
