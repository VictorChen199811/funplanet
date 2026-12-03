import { bracketLabel, isEliminationFormat, isRoundRobinFormat, isTeamFormat, placementRange, tiebreakSections, WIN_ONLY_GAMES, type EventBoard, type HeatView, type MatchView } from '@funplanet/shared';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { CrossTable } from '../components/CrossTable';
import { roundLabel } from '../components/Board';
import styles from './AdminBoard.module.css';

/** 後台賽程：和前台一樣排成樹狀圖，但不放頭像、稱號、姓名條等裝飾，只有會員名稱與比分 */

type MatchHref = (m: MatchView) => string | undefined;
type HeatHref = (h: HeatView) => string | undefined;
type Player = MatchView['player1'];

function Card({ href, live, children }: { href?: string; live: boolean; children: ReactNode }) {
  const cls = live ? styles.cardLive : styles.card;
  return href ? (
    <Link to={href} className={cls}>
      {children}
    </Link>
  ) : (
    <div className={cls}>{children}</div>
  );
}

function Line({ name, score, strong }: { name: string; score: ReactNode; strong: boolean }) {
  return (
    <span className={strong ? styles.lineWon : styles.line}>
      <span className={styles.name} title={name}>
        {name}
      </span>
      <span className={`${styles.score} num`}>{score}</span>
    </span>
  );
}

function MatchCard({ match, winOnly, href }: { match: MatchView; winOnly: boolean; href?: string }) {
  const done = match.status === 'done';
  const won = (p: Player) => done && p !== null && match.winnerEntryId === p.entryId;
  const score = (p: Player, s: number) => (!p ? '' : winOnly ? (won(p) ? '勝' : '') : s);
  return (
    <Card href={href} live={match.status === 'live'}>
      {match.isBye ? (
        <>
          <Line name={match.player1?.name ?? '待定'} score="晉級" strong />
          <Line name="輪空" score="" strong={false} />
        </>
      ) : (
        <>
          <Line name={match.player1?.name ?? '待定'} score={score(match.player1, match.score1)} strong={won(match.player1)} />
          <Line name={match.player2?.name ?? '待定'} score={score(match.player2, match.score2)} strong={won(match.player2)} />
        </>
      )}
    </Card>
  );
}

function HeatCard({ heat, href }: { heat: HeatView; href?: string }) {
  const lanes = heat.status === 'done' ? [...heat.lanes].sort((a, b) => (a.place ?? 99) - (b.place ?? 99)) : heat.lanes;
  return (
    <Card href={href} live={heat.status === 'live'}>
      <span className={styles.heatHead}>
        {heat.final ? '決賽組' : `第 ${heat.slot + 1} 組．前 ${heat.advance} 名晉級`}
      </span>
      {lanes.map((lane) => (
        <Line key={lane.lane} name={lane.player?.name ?? lane.source ?? '待定'} score={lane.place ?? ''} strong={lane.advanced || (heat.final && lane.place === 1)} />
      ))}
    </Card>
  );
}

interface Column {
  key: string;
  title: string;
  cards: { key: string; match?: string; node: ReactNode }[];
}

/** 每輪一欄；main 有值時畫出「這場勝者 → 下一輪哪一場」的連接線 */
function Tree({ columns, main }: { columns: Column[]; main?: MatchView[] }) {
  const tree = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<{ w: number; h: number; paths: { d: string; won: boolean }[] }>({ w: 0, h: 0, paths: [] });
  useLayoutEffect(() => {
    const box = tree.current;
    if (!box || !main) return;
    const measure = () => {
      const origin = box.getBoundingClientRect();
      const rectOf = (key: string) => {
        const card = box.querySelector(`[data-match="${key}"]`)?.firstElementChild;
        if (!card) return null;
        const r = card.getBoundingClientRect();
        return { left: r.left - origin.left, right: r.right - origin.left, mid: r.top - origin.top + r.height / 2 };
      };
      const paths = main.flatMap((m) => {
        const from = rectOf(`${m.round}:${m.slot}`);
        const to = rectOf(`${m.round + 1}:${Math.floor(m.slot / 2)}`);
        if (!from || !to) return [];
        const turn = to.left - Math.min(16, (to.left - from.right) / 2);
        return [{ d: `M${from.right} ${from.mid}H${turn}V${to.mid}H${to.left}`, won: m.status === 'done' && m.winnerEntryId !== null }];
      });
      setLines({ w: box.scrollWidth, h: box.scrollHeight, paths });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [main]);
  return (
    <div className={styles.scroll}>
      <div ref={tree} className={styles.tree}>
        {main && (
          <svg className={styles.connectors} width={lines.w} height={lines.h} aria-hidden="true">
            {lines.paths.map((p, i) => (
              <path key={i} d={p.d} className={p.won ? styles.connectorWon : undefined} />
            ))}
          </svg>
        )}
        {columns.map((c) => (
          <section key={c.key} className={styles.column}>
            <h3 className={styles.title}>{c.title}</h3>
            <ul className={styles.columnList}>
              {c.cards.map((card) => (
                <li key={card.key} className={styles.slot} data-match={card.match}>
                  {card.node}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

function Bracket({ matches, winOnly, matchHref }: { matches: MatchView[]; winOnly: boolean; matchHref?: MatchHref }) {
  const main = useMemo(() => matches.filter((m) => m.bracket === 'main'), [matches]);
  const rounds = [...new Set(main.map((m) => m.round))].sort((a, b) => a - b);
  const cardOf = (m: MatchView) => ({ key: String(m.id), match: m.bracket === 'main' ? `${m.round}:${m.slot}` : undefined, node: <MatchCard match={m} winOnly={winOnly} href={matchHref?.(m)} /> });
  const columns: Column[] = rounds.map((round) => {
    const list = main.filter((m) => m.round === round).sort((a, b) => a.slot - b.slot);
    return { key: `r${round}`, title: roundLabel(list.length, round), cards: list.map(cardOf) };
  });
  // 季軍賽排在決賽前面，決賽留在最右邊收尾
  const third = matches.find((m) => m.bracket === 'p3-4');
  if (third && columns.length > 0) columns.splice(columns.length - 1, 0, { key: 'p3-4', title: '季軍賽', cards: [cardOf(third)] });
  const placements = [...new Set(matches.map((m) => m.bracket))]
    .flatMap((bracket) => {
      const range = placementRange(bracket);
      return range && bracket !== 'p3-4' ? [{ bracket, ...range }] : [];
    })
    .sort((a, b) => a.lo - b.lo || b.hi - a.hi);
  return (
    <div className={styles.board}>
      <Tree columns={columns} main={main} />
      {placements.map(({ bracket }) => (
        <section key={bracket}>
          <h3 className={styles.title}>{bracketLabel(bracket)}</h3>
          <ul className={styles.grid}>
            {matches
              .filter((m) => m.bracket === bracket)
              .sort((a, b) => a.round - b.round || a.slot - b.slot)
              .map((m) => (
                <li key={m.id}>
                  <MatchCard match={m} winOnly={winOnly} href={matchHref?.(m)} />
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** 循環賽：依輪次列出，最新一輪在前 */
function Rounds({ matches, winOnly, matchHref }: { matches: MatchView[]; winOnly: boolean; matchHref?: MatchHref }) {
  const rounds = [...new Set(matches.map((m) => m.round))].sort((a, b) => b - a);
  return (
    <div className={styles.board}>
      {rounds.map((round) => (
        <section key={round}>
          <h3 className={styles.title}>第 {round} 輪</h3>
          <ul className={styles.grid}>
            {matches
              .filter((m) => m.round === round)
              .sort((a, b) => a.slot - b.slot)
              .map((m) => (
                <li key={m.id}>
                  <MatchCard match={m} winOnly={winOnly} href={matchHref?.(m)} />
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function AdminBoard({ board, matchHref, heatHref }: { board: EventBoard; matchHref?: MatchHref; heatHref?: HeatHref }) {
  if (board.matches.length === 0 && board.heats.length === 0) return <p className="muted">尚未產生賽程。</p>;
  if (board.format === 'heats') {
    const rounds = [...new Set(board.heats.map((h) => h.round))].sort((a, b) => a - b);
    const columns: Column[] = rounds.map((round) => {
      const list = board.heats.filter((h) => h.round === round).sort((a, b) => a.slot - b.slot);
      return { key: `r${round}`, title: list[0]?.final ? '決賽' : `第 ${round} 輪`, cards: list.map((h) => ({ key: String(h.id), node: <HeatCard heat={h} href={heatHref?.(h)} /> })) };
    });
    return <Tree columns={columns} />;
  }
  const winOnly = WIN_ONLY_GAMES.includes(board.game);
  const main = board.matches.filter((m) => m.stage === 'main');
  if (isEliminationFormat(board.format)) return <Bracket matches={main} winOnly={winOnly} matchHref={matchHref} />;
  const playoff = board.matches.filter((m) => m.stage === 'playoff');
  const tiebreaks = tiebreakSections(board.matches);
  return (
    <div className={styles.board}>
      {playoff.length > 0 && (
        <section className={styles.board}>
          <h3 className={styles.stageTitle}>決賽圈</h3>
          <Bracket matches={playoff} winOnly={winOnly} matchHref={matchHref} />
        </section>
      )}
      {tiebreaks.map((t) => (
        <section key={t.key} className={styles.board}>
          <h3 className={styles.stageTitle}>同分加賽：{t.title}</h3>
          {t.roundRobin.length > 1 && <CrossTable matches={t.roundRobin} game={board.game} matchHref={matchHref} caption="小循環對戰表" teams={isTeamFormat(board.format)} />}
          <Rounds matches={t.roundRobin} winOnly={winOnly} matchHref={matchHref} />
          {t.eliminations.map((e) => (
            <section key={e.key} className={styles.board}>
              <h4 className={styles.stageTitle}>{e.title}</h4>
              <Bracket matches={e.matches} winOnly={winOnly} matchHref={matchHref} />
            </section>
          ))}
        </section>
      ))}
      {isRoundRobinFormat(board.format) && <CrossTable matches={main} game={board.game} matchHref={matchHref} teams={isTeamFormat(board.format)} />}
      <Rounds matches={main} winOnly={winOnly} matchHref={matchHref} />
    </div>
  );
}
