import { EventThumbnail } from './EventThumbnail';
import { MatchIdentity } from './MatchIdentity';
import { eventFormatLabel, GAME_LABELS, heatLabel, matchLabel, WIN_ONLY_GAMES, type EventBoard, type HeatView, type EventSummary, type MatchView } from '@funplanet/shared';
import { Link } from 'react-router';
import { formatTime } from '../lib/format';
import { useResource } from '../lib/hooks';
import styles from './LiveCourt.module.css';
import { PassSectionHead } from './PlayerPass';

const MAX_BOUTS = 3;

function Bout({ match, winOnly }: { match: MatchView; winOnly: boolean }) {
  if (winOnly) {
    return (
      <span className={styles.bout}>
        <span className={styles.side}>
          <span className={styles.player}><MatchIdentity player={match.player1} fit /></span>
        </span>
        <span className={styles.pivot} aria-hidden="true" />
        <span className={styles.sideRight}>
          <span className={styles.player}><MatchIdentity player={match.player2} mirror fit /></span>
        </span>
      </span>
    );
  }
  return (
    <span className={styles.bout}>
      <span className={styles.side}>
        <span className={styles.player}><MatchIdentity player={match.player1} fit /></span>
        <span className={`${styles.score} num`}>{match.player1 ? match.score1 : '–'}</span>
      </span>
      <span className={styles.pivot} aria-hidden="true" />
      <span className={styles.sideRight}>
        <span className={styles.player}><MatchIdentity player={match.player2} mirror fit /></span>
        <span className={`${styles.score} num`}>{match.player2 ? match.score2 : '–'}</span>
      </span>
    </span>
  );
}

type CourtsLayout = 'stack' | 'row';

/** row：賽事頁的場上比分在寬螢幕一字排開；stack：首頁賽事卡右側直向疊放 */
const courtsClass = (layout: CourtsLayout) => (layout === 'row' ? `${styles.courts} ${styles.courtsRow}` : styles.courts);

function LiveHeats({ heats, loading, layout }: { heats: HeatView[]; loading: boolean; layout: CourtsLayout }) {
  const live = heats.filter((h) => h.status === 'live');
  const waiting = heats.filter((h) => h.status === 'ready');
  const shown = live.slice(0, MAX_BOUTS);
  if (shown.length > 0) {
    return (
      <span className={courtsClass(layout)}>
        {shown.map((h) => (
          <span key={h.id} className={styles.court}>
            <span className={styles.round}>{heatLabel(h)}</span>
            <span className={styles.heatPlayers}>
              {h.lanes.map((l) => (
                <span key={l.lane} className={styles.player}>
                  <MatchIdentity player={l.player} />
                </span>
              ))}
            </span>
          </span>
        ))}
        {live.length > shown.length && <span className={styles.more}>另有 {live.length - shown.length} 組比賽中</span>}
      </span>
    );
  }
  if (waiting.length > 0) return <span className={styles.wait}>下一組等待裁判，共 {waiting.length} 組。</span>;
  return <span className={styles.wait}>{loading ? '正在載入賽況' : '等待下一輪選手確定。'}</span>;
}

export function LiveCourts({
  matches,
  heats,
  loading = false,
  winOnly = false,
  layout = 'stack',
}: {
  matches: MatchView[];
  heats?: HeatView[];
  loading?: boolean;
  winOnly?: boolean;
  layout?: CourtsLayout;
}) {
  if (heats && heats.length > 0) return <LiveHeats heats={heats} loading={loading} layout={layout} />;
  const live = matches.filter((m) => m.status === 'live' && !m.isBye);
  const waiting = matches.filter((m) => m.status === 'ready' && !m.isBye);
  const shown = live.slice(0, MAX_BOUTS);
  const extra = live.length - shown.length;
  const first = shown[0];
  if (first) {
    const sharedRound = shown.every((m) => matchLabel(m) === matchLabel(first));
    return (
      <span className={courtsClass(layout)}>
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
      <LiveCourts matches={board.data?.matches ?? []} heats={board.data?.heats} loading={board.loading} winOnly={WIN_ONLY_GAMES.includes(event.game)} />
    </Link>
  );
}

/** 進行中的賽事提到時間列最上面，場上比分就是高光 */
export function LiveStage({ events }: { events: EventSummary[] }) {
  if (events.length === 0) return null;
  return (
    <section className={styles.stage} aria-label="現在">
      <PassSectionHead en="Live" zh="現在" />
      <div className={styles.band}>
        {events.map((event) => (
          <Peek key={event.id} event={event} />
        ))}
      </div>
    </section>
  );
}
