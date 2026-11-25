import { bracketLabel, isEliminationFormat, placementRange, WIN_ONLY_GAMES, type EventBoard, type HeatView, type MatchView } from '@funplanet/shared';
import { Link } from 'react-router';
import { roundLabel } from '../components/Board';
import styles from './AdminBoard.module.css';

/** 後台賽程：不用前台的樹狀圖與裝飾，只列出每場的選手名稱與比分 */

type MatchHref = (m: MatchView) => string | undefined;
type HeatHref = (h: HeatView) => string | undefined;

interface Group {
  key: string;
  title: string;
  list: MatchView[];
}

function matchGroups(board: EventBoard): Group[] {
  const groups: Group[] = [];
  for (const stage of ['playoff', 'main'] as const) {
    const matches = board.matches.filter((m) => m.stage === stage);
    if (matches.length === 0) continue;
    const elimination = stage === 'playoff' || isEliminationFormat(board.format);
    const prefix = stage === 'playoff' ? '決賽圈．' : '';
    const main = matches.filter((m) => m.bracket === 'main');
    const rounds = [...new Set(main.map((m) => m.round))].sort((a, b) => a - b);
    for (const round of rounds) {
      const list = main.filter((m) => m.round === round).sort((a, b) => a.slot - b.slot);
      groups.push({ key: `${stage}:${round}`, title: prefix + (elimination ? roundLabel(list.length, round) : `第 ${round} 輪`), list });
    }
    const placements = [...new Set(matches.map((m) => m.bracket))]
      .flatMap((bracket) => {
        const range = placementRange(bracket);
        return range ? [{ bracket, ...range }] : [];
      })
      .sort((a, b) => a.lo - b.lo || b.hi - a.hi);
    for (const { bracket } of placements) {
      const list = matches.filter((m) => m.bracket === bracket).sort((a, b) => a.round - b.round || a.slot - b.slot);
      groups.push({ key: `${stage}:${bracket}`, title: prefix + (bracketLabel(bracket) ?? bracket), list });
    }
  }
  return groups;
}

function StatusNote({ status }: { status: MatchView['status'] }) {
  if (status !== 'live') return <span className={styles.status} />;
  return <span className={styles.live}>進行中</span>;
}

function MatchRow({ match, winOnly, href }: { match: MatchView; winOnly: boolean; href?: string }) {
  const done = match.status === 'done';
  const won = (p: MatchView['player1']) => done && p !== null && match.winnerEntryId === p.entryId;
  const nameCls = (p: MatchView['player1']) => (won(p) ? styles.winner : styles.name);
  const score = (p: MatchView['player1'], s: number) => (!p ? '' : winOnly ? (won(p) ? '勝' : done ? '敗' : '') : s);
  const body = match.isBye ? (
    <>
      <span className={styles.winner}>{match.player1?.name ?? '待定'}</span>
      <span className={styles.score}>輪空晉級</span>
      <span className={styles.name} />
      <span className={styles.status} />
    </>
  ) : (
    <>
      <span className={nameCls(match.player1)}>{match.player1?.name ?? '待定'}</span>
      <span className={`${styles.score} num`}>
        {score(match.player1, match.score1)}
        <span className={styles.sep}>:</span>
        {score(match.player2, match.score2)}
      </span>
      <span className={`${nameCls(match.player2)} ${styles.right}`}>{match.player2?.name ?? '待定'}</span>
      <StatusNote status={match.status} />
    </>
  );
  return <li>{href ? <Link to={href} className={styles.row}>{body}</Link> : <div className={styles.row}>{body}</div>}</li>;
}

function HeatBlock({ heat, href }: { heat: HeatView; href?: string }) {
  const lanes = heat.status === 'done' ? [...heat.lanes].sort((a, b) => (a.place ?? 99) - (b.place ?? 99)) : heat.lanes;
  const body = (
    <>
      <span className={styles.heatHead}>
        {heat.final ? '決賽組' : `第 ${heat.slot + 1} 組`}
        <StatusNote status={heat.status} />
      </span>
      {lanes.map((lane) => (
        <span key={lane.lane} className={styles.lane}>
          <span className={`${styles.place} num`}>{lane.place ?? ''}</span>
          <span className={lane.advanced || (heat.final && lane.place === 1) ? styles.winner : styles.name}>{lane.player?.name ?? lane.source ?? '待定'}</span>
        </span>
      ))}
    </>
  );
  return <li>{href ? <Link to={href} className={styles.heat}>{body}</Link> : <div className={styles.heat}>{body}</div>}</li>;
}

export function AdminBoard({ board, matchHref, heatHref }: { board: EventBoard; matchHref?: MatchHref; heatHref?: HeatHref }) {
  if (board.matches.length === 0 && board.heats.length === 0) return <p className="muted">尚未產生賽程。</p>;
  if (board.format === 'heats') {
    const rounds = [...new Set(board.heats.map((h) => h.round))].sort((a, b) => a - b);
    return (
      <div className={styles.board}>
        {rounds.map((round) => {
          const list = board.heats.filter((h) => h.round === round).sort((a, b) => a.slot - b.slot);
          return (
            <section key={round}>
              <h3 className={styles.title}>{list[0]?.final ? '決賽' : `第 ${round} 輪`}</h3>
              <ul className={styles.heats}>
                {list.map((h) => (
                  <HeatBlock key={h.id} heat={h} href={heatHref?.(h)} />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    );
  }
  const winOnly = WIN_ONLY_GAMES.includes(board.game);
  return (
    <div className={styles.board}>
      {matchGroups(board).map((g) => (
        <section key={g.key}>
          <h3 className={styles.title}>{g.title}</h3>
          <ul className={styles.list}>
            {g.list.map((m) => (
              <MatchRow key={m.id} match={m} winOnly={winOnly} href={matchHref?.(m)} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
