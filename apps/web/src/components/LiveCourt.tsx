import { EventThumbnail } from './EventThumbnail';
import { MatchIdentity } from './MatchIdentity';
import { eventFormatLabel, GAME_LABELS, matchLabel, WIN_ONLY_GAMES, type EventBoard, type EventSummary, type MatchView } from '@funplanet/shared';
import { Link } from 'react-router';
import { formatTime } from '../lib/format';
import { useResource } from '../lib/hooks';
import styles from './LiveCourt.module.css';

const MAX_BOUTS = 3;

function Bout({ match, winOnly }: { match: MatchView; winOnly: boolean }) {
  if (winOnly) {
    return (
      <span className={styles.bout}>
        <span className={styles.side}>
          <span className={styles.player}><MatchIdentity player={match.player1} /></span>
        </span>
        <span className={styles.pivot} aria-hidden="true" />
        <span className={styles.sideRight}>
          <span className={styles.player}><MatchIdentity player={match.player2} /></span>
        </span>
      </span>
    );
  }
  return (
    <span className={styles.bout}>
      <span className={styles.side}>
        <span className={styles.player}><MatchIdentity player={match.player1} /></span>
        <span className={`${styles.score} num`}>{match.player1 ? match.score1 : '–'}</span>
      </span>
      <span className={styles.pivot} aria-hidden="true" />
      <span className={styles.sideRight}>
        <span className={styles.player}><MatchIdentity player={match.player2} /></span>
        <span className={`${styles.score} num`}>{match.player2 ? match.score2 : '–'}</span>
      </span>
    </span>
  );
}

export function LiveCourts({ matches, loading = false, winOnly = false }: { matches: MatchView[]; loading?: boolean; winOnly?: boolean }) {
  const live = matches.filter((m) => m.status === 'live' && !m.isBye);
  const waiting = matches.filter((m) => m.status === 'ready' && !m.isBye);
  const shown = live.slice(0, MAX_BOUTS);
  const extra = live.length - shown.length;
  const first = shown[0];
  if (first) {
    const sharedRound = shown.every((m) => matchLabel(m) === matchLabel(first));
    return (
      <span className={styles.courts}>
        {sharedRound && <span className={styles.round}>{matchLabel(first)}</span>}
        {shown.map((m) => (
          <span key={m.id} className={styles.court}>
            {!sharedRound && <span className={styles.round}>{matchLabel(m)}</span>}
            <Bout match={m} winOnly={winOnly} />
          </span>
        ))}
        {extra > 0 && <span className={styles.more}>另有 {extra} 場比賽中</span>}
      </span>
    );
  }
  if (waiting.length > 0) return <span className={styles.wait}>下一場等待裁判，共 {waiting.length} 場。</span>;
  return <span className={styles.wait}>{loading ? '正在載入比分' : '等待下一輪對手。'}</span>;
}

function Peek({ event }: { event: EventSummary }) {
  const board = useResource<EventBoard>(`/dojo/events/${event.id}/board`, { pollMs: 3000 });
  return (
    <Link to={`/events/${event.id}`} className={styles.event}>
      <span className={styles.head}>
        <span className={styles.thumbnail}><EventThumbnail url={event.coverUrl} /></span>
        <span className={styles.identity}>
          <span className={styles.name}>{event.name}</span>
          <span className={styles.meta}>
            <time className="num" dateTime={event.startsAt}>{formatTime(event.startsAt)}</time>
            <span className={styles.liveMark}>
              <span className={styles.dot} aria-hidden="true" />
              進行中
            </span>
            <span>{GAME_LABELS[event.game]}</span>
            {eventFormatLabel(event) && <span>{eventFormatLabel(event)}</span>}
          </span>
        </span>
      </span>
      <LiveCourts matches={board.data?.matches ?? []} loading={board.loading} winOnly={WIN_ONLY_GAMES.includes(event.game)} />
    </Link>
  );
}

/** 進行中的賽事提到時間列最上面，場上比分就是高光 */
export function LiveStage({ events }: { events: EventSummary[] }) {
  if (events.length === 0) return null;
  return (
    <section className={styles.stage} aria-label="現在">
      <h2 className={styles.title}>現在</h2>
      <div className={styles.band}>
        {events.map((event) => (
          <Peek key={event.id} event={event} />
        ))}
      </div>
    </section>
  );
}
