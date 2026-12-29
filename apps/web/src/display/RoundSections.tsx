import { isEliminationFormat, WIN_ONLY_GAMES, type EventBoard, type Game, type MatchView } from '@funplanet/shared';
import { useEffect, useState } from 'react';
import { roundLabel } from '../components/Board';
import { DecoAvatar, decoBar } from './Decorated';
import styles from './RoundSections.module.css';

const PER_SECTION = 4;
const SECTION_MS = 10_000;

/** 十六強以上整棵樹縮得太小。瑞士輪和循環賽只在決賽圈分區。 */
export function largeBracket(board: EventBoard) {
  const stage = isEliminationFormat(board.format) ? 'main' : 'playoff';
  const matches = board.matches.filter((m) => m.stage === stage && m.bracket === 'main');
  return matches.filter((m) => m.round === 1).length > PER_SECTION ? matches : null;
}

function BracketMatch({ match, winOnly }: { match: MatchView; winOnly: boolean }) {
  return (
    <div className={styles.match} data-status={match.status}>
      {match.status === 'live' && <span className={styles.live}>進行中</span>}
      {[match.player1, match.player2].map((player, i) => {
        const won = player && (match.isBye || player.entryId === match.winnerEntryId);
        const score = i === 0 ? match.score1 : match.score2;
        const [bar, host] = decoBar(player);
        return (
          <div key={i} className={`${styles.side} ${host}`} data-won={won ? '' : undefined}>
            {bar}
            {player && <DecoAvatar player={player} size={24} />}
            <span className={styles.name}>{player?.name ?? (match.isBye ? '輪空' : '待定')}</span>
            {player && (
              <strong className="num">
                {match.isBye ? '晉級' : winOnly ? (won ? '勝' : '') : score}
              </strong>
            )}
          </div>
        );
      })}
    </div>
  );
}

interface Section {
  index: number;
  here: MatchView[];
  ahead: MatchView[];
  live: boolean;
  ready: boolean;
}

export function RoundSections({ matches, game }: { matches: MatchView[]; game: Game }) {
  const live = matches.filter((m) => m.status === 'live');
  const open = matches.filter((m) => !m.isBye && m.status !== 'done');
  const active = live.length ? live : open;
  const last = Math.max(...matches.map((m) => m.round));
  const round = active.length ? Math.min(...active.map((m) => m.round)) : last;
  const list = (r: number) => matches.filter((m) => m.round === r).sort((a, b) => a.slot - b.slot);
  const current = list(round);
  const next = list(round + 1);
  const sections: Section[] = [];
  for (let i = 0; i < current.length; i += PER_SECTION) {
    const here = current.slice(i, i + PER_SECTION);
    const slots = new Set(here.map((m) => Math.floor(m.slot / 2)));
    const ahead = next.filter((m) => slots.has(m.slot));
    const pair = [...here, ...ahead];
    sections.push({
      index: sections.length,
      here,
      ahead,
      live: pair.some((m) => m.status === 'live'),
      ready: pair.some((m) => m.status === 'ready'),
    });
  }
  // 新開打或換輪時立即回到直播區，單純比分更新不重設計時。
  const key = [round, ...sections.filter((s) => s.live).map((s) => s.index)].join(':');
  return (
    <Carousel
      key={key}
      sections={sections}
      winOnly={WIN_ONLY_GAMES.includes(game)}
      title={roundLabel(current.length, round)}
      nextTitle={next.length ? roundLabel(next.length, round + 1) : ''}
    />
  );
}

function Carousel({ sections, winOnly, title, nextTitle }: { sections: Section[]; winOnly: boolean; title: string; nextTitle: string }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (sections.length < 2) return;
    const id = window.setInterval(() => setStep((s) => s + 1), SECTION_MS);
    return () => window.clearInterval(id);
  }, [sections.length]);

  // 先播進行中的區段。其他區較多時，穿插直播區，也讓每一區都有機會播到。
  const live = sections.filter((s) => s.live);
  const rest = sections.filter((s) => !s.live).sort((a, b) => Number(b.ready) - Number(a.ready));
  const order = live.length > 0 && live.length < rest.length
    ? rest.flatMap((s, i) => [live[i % live.length]!, s])
    : [...live, ...rest];
  const page = order[step % order.length]!;
  return (
    <div className={styles.sections}>
      <div className={styles.heading}>
        <h3>{title}</h3>
        {sections.length > 1 && <span className="num">第 {page.index + 1} / {sections.length} 區</span>}
        <h3>{nextTitle}</h3>
      </div>
      <div key={page.index} className={styles.rounds} data-section={page.index + 1}>
        <div className={styles.column}>
          {page.here.map((m) => <BracketMatch key={m.id} match={m} winOnly={winOnly} />)}
        </div>
        {page.ahead.length > 0 && (
          <div className={styles.column}>
            {page.ahead.map((m) => (
              <div key={m.id} className={styles.destination}>
                <BracketMatch match={m} winOnly={winOnly} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
