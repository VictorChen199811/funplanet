import { WIN_ONLY_GAMES, type Game, type MatchView } from '@funplanet/shared';
import { Link } from 'react-router';
import styles from './CrossTable.module.css';

type MatchHref = (m: MatchView) => string | undefined;

interface Player {
  entryId: number;
  name: string;
}

/** 循環賽對戰表的選手：依報名順序（entryId） */
function playersOf(matches: readonly MatchView[]): Player[] {
  const players = new Map<number, Player>();
  for (const m of matches) {
    for (const p of [m.player1, m.player2]) if (p) players.set(p.entryId, { entryId: p.entryId, name: p.name });
  }
  return [...players.values()].sort((a, b) => a.entryId - b.entryId);
}

/**
 * 循環賽對戰表：列與欄都是選手，格子是「列選手：欄選手」的比分。
 * 每對選手只打一場，所以對角線兩側是同一場、比分左右對調。團體循環賽（teams）的列與欄是隊伍。
 */
export function CrossTable({
  matches,
  game,
  matchHref,
  caption = '循環賽對戰表',
  teams = false,
}: {
  matches: readonly MatchView[];
  game: Game;
  matchHref?: MatchHref;
  caption?: string;
  teams?: boolean;
}) {
  const unit = teams ? '隊伍' : '選手';
  const played = matches.filter((m) => !m.isBye && m.player1 && m.player2);
  const players = playersOf(played);
  if (players.length < 2) return null;
  const winOnly = WIN_ONLY_GAMES.includes(game);
  const byPair = new Map<string, MatchView>();
  for (const m of played) {
    byPair.set(`${m.player1!.entryId}:${m.player2!.entryId}`, m);
    byPair.set(`${m.player2!.entryId}:${m.player1!.entryId}`, m);
  }

  const cell = (row: Player, col: Player) => {
    if (row.entryId === col.entryId) return <td key={col.entryId} className={styles.self} aria-label={teams ? '同一隊' : '同一位選手'} />;
    const m = byPair.get(`${row.entryId}:${col.entryId}`);
    if (!m) return <td key={col.entryId} className={styles.empty} />;
    const first = m.player1!.entryId === row.entryId;
    const mine = first ? m.score1 : m.score2;
    const theirs = first ? m.score2 : m.score1;
    const done = m.status === 'done';
    const won = done && m.winnerEntryId === row.entryId;
    let text: string;
    if (done) text = winOnly ? (won ? '勝' : '敗') : `${mine}:${theirs}`;
    else if (m.status === 'live') text = winOnly ? '進行中' : `${mine}:${theirs}`;
    else text = '－';
    const cls = [styles.score, done ? (won ? styles.win : styles.loss) : m.status === 'live' ? styles.live : styles.pending].join(' ');
    const href = matchHref?.(m);
    const label = `${row.name} 對 ${col.name}：${done ? `${won ? '勝' : '敗'} ${mine}:${theirs}` : m.status === 'live' ? '進行中' : '尚未開打'}`;
    return (
      <td key={col.entryId} className={cls} aria-label={label} title={`第 ${m.round} 輪`}>
        {href ? <Link to={href}>{text}</Link> : text}
      </td>
    );
  };

  return (
    <div className={styles.scroll}>
      <table className={styles.table}>
        <caption className={styles.caption}>{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={styles.corner}>
              <span className={styles.cornerCol}>對手</span>
              <span className={styles.cornerRow}>{unit}</span>
            </th>
            {players.map((p) => (
              <th key={p.entryId} scope="col" className={styles.colHead} title={p.name}>
                {p.name}
              </th>
            ))}
            <th scope="col" className={styles.record}>
              勝–敗
            </th>
          </tr>
        </thead>
        <tbody>
          {players.map((row) => {
            const mine = played.filter((m) => m.status === 'done' && (m.player1!.entryId === row.entryId || m.player2!.entryId === row.entryId));
            const wins = mine.filter((m) => m.winnerEntryId === row.entryId).length;
            return (
              <tr key={row.entryId}>
                <th scope="row" className={styles.rowHead} title={row.name}>
                  {row.name}
                </th>
                {players.map((col) => cell(row, col))}
                <td className={styles.record}>
                  {wins}–{mine.length - wins}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
