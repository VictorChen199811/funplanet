import type { EventBoard, MatchView } from '@funplanet/shared';
import { Link } from 'react-router';
import styles from './Board.module.css';

export function roundLabel(matchCount: number, round: number): string {
  const names: Record<number, string> = { 1: '決賽', 2: '準決賽', 4: '八強', 8: '十六強', 16: '三十二強', 32: '六十四強' };
  return names[matchCount] ?? `第 ${round} 輪`;
}

function Side({ player, score, won, done }: { player: MatchView['player1']; score: number; won: boolean; done: boolean }) {
  return (
    <span className={won ? styles.winner : done ? styles.loser : styles.side}>
      <span className={styles.player}>{player ? player.name : '待定'}</span>
      <span className={`${styles.score} num`}>{player ? score : ''}</span>
    </span>
  );
}

export function MatchCard({ match, href }: { match: MatchView; href?: string }) {
  const done = match.status === 'done';
  const body = (
    <>
      {match.isBye ? (
        <span className={styles.winner}>
          <span className={styles.player}>{match.player1?.name}</span>
          <span className={styles.bye}>輪空晉級</span>
        </span>
      ) : (
        <>
          <Side player={match.player1} score={match.score1} won={done && match.winnerEntryId === match.player1?.entryId} done={done} />
          <Side player={match.player2} score={match.score2} won={done && match.winnerEntryId === match.player2?.entryId} done={done} />
        </>
      )}
      {match.status === 'live' && (
        <span className={styles.live}>
          <span className={styles.liveDot} aria-hidden="true" />
          進行中
        </span>
      )}
    </>
  );
  const cls = match.status === 'live' ? styles.cardLive : styles.card;
  return href ? (
    <Link to={href} className={cls}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function Bracket({ board, matchHref }: { board: EventBoard; matchHref?: (m: MatchView) => string | undefined }) {
  const main = board.matches.filter((m) => m.bracket === 'main');
  const rounds = [...new Set(main.map((m) => m.round))].sort((a, b) => a - b);
  const third = board.matches.find((m) => m.bracket === 'third');
  return (
    <div className={styles.bracketScroll}>
      <ol className={styles.bracket} aria-label="賽程表">
        {rounds.map((round) => {
          const list = main.filter((m) => m.round === round).sort((a, b) => a.slot - b.slot);
          return (
            <li key={round} className={styles.round}>
              <h3 className={styles.roundTitle}>{roundLabel(list.length, round)}</h3>
              <ul className={styles.roundList}>
                {list.map((m) => (
                  <li key={m.id} className={styles.slot}>
                    <MatchCard match={m} href={matchHref?.(m)} />
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
        {third && (
          <li className={styles.round}>
            <h3 className={styles.roundTitle}>季軍賽</h3>
            <ul className={styles.roundList}>
              <li className={styles.slot}>
                <MatchCard match={third} href={matchHref?.(third)} />
              </li>
            </ul>
          </li>
        )}
      </ol>
    </div>
  );
}

export function RoundsList({ board, matchHref }: { board: EventBoard; matchHref?: (m: MatchView) => string | undefined }) {
  const rounds = [...new Set(board.matches.map((m) => m.round))].sort((a, b) => b - a);
  return (
    <div className={styles.rounds}>
      {rounds.map((round) => (
        <section key={round}>
          <h3 className={styles.roundTitle}>第 {round} 輪</h3>
          <ul className={styles.grid}>
            {board.matches
              .filter((m) => m.round === round)
              .sort((a, b) => a.slot - b.slot)
              .map((m) => (
                <li key={m.id}>
                  <MatchCard match={m} href={matchHref?.(m)} />
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function Standings({ board }: { board: EventBoard }) {
  if (board.standings.length === 0) return null;
  return (
    <div className="table-scroll">
      <table className="table">
        <caption className="visually-hidden">目前戰績</caption>
        <thead>
          <tr>
            <th scope="col">名次</th>
            <th scope="col">選手</th>
            <th scope="col">勝</th>
            <th scope="col">敗</th>
            <th scope="col">得失分</th>
          </tr>
        </thead>
        <tbody>
          {board.standings.map((s) => (
            <tr key={s.entryId}>
              <td className="num">{s.rank}</td>
              <td>
                <strong>{s.name}</strong>
                {s.teamName && <span className="muted">　{s.teamName}</span>}
              </td>
              <td className="num">{s.wins}</td>
              <td className="num">{s.losses}</td>
              <td className="num">{s.pointDiff > 0 ? `+${s.pointDiff}` : s.pointDiff}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BoardView({ board, matchHref }: { board: EventBoard; matchHref?: (m: MatchView) => string | undefined }) {
  if (board.matches.length === 0) return <p className="muted">尚未產生賽程。</p>;
  if (board.format === 'single_elimination') return <Bracket board={board} matchHref={matchHref} />;
  return (
    <div className="stack">
      <Standings board={board} />
      <RoundsList board={board} matchHref={matchHref} />
    </div>
  );
}
