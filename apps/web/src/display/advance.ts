import { bracketLabel, isEliminationFormat, WIN_ONLY_GAMES, type EventBoard, type MatchPlayer, type MatchView } from '@funplanet/shared';
import { roundLabel } from '../components/Board';

/** 一場淘汰賽打完、勝方晉級（或奪冠）時播放的字卡內容 */
export interface DisplayAdvance {
  /** 佇列裡的唯一鍵 */
  id: string;
  winnerName: string;
  opponentName: string;
  winnerScore: number;
  opponentScore: number;
  /** 只記勝負的遊戲不顯示比分 */
  showScore: boolean;
  /** 剛打完的這一場，例如「八強」「決賽圈 準決賽」 */
  matchLabel: string;
  /** 勝方要去的下一場；冠軍時為 null */
  nextLabel: string | null;
  champion: boolean;
}

const sideOf = (m: MatchView, entryId: number): 1 | 2 | null => (m.player1?.entryId === entryId ? 1 : m.player2?.entryId === entryId ? 2 : null);

/** 和賽程樹同一套輪次名稱：決賽、準決賽、八強…；排位賽用名次區間 */
function labelOf(board: EventBoard, m: MatchView): string {
  const placement = bracketLabel(m.bracket);
  const count = board.matches.filter((x) => x.stage === m.stage && x.bracket === m.bracket && x.round === m.round).length;
  const label = placement ?? roundLabel(count, m.round);
  return m.stage === 'playoff' ? `決賽圈 ${label}` : label;
}

/** 這一場是不是籤表上的淘汰賽（循環賽、瑞士輪、加賽不算晉級） */
function isKnockout(board: EventBoard, m: MatchView): boolean {
  if (m.stage === 'playoff') return true;
  return m.stage === 'main' && isEliminationFormat(board.format);
}

/** 整場賽事的冠軍戰：最後一個階段的主籤表、最後一輪、只有一場 */
function isTitleMatch(board: EventBoard, m: MatchView): boolean {
  if (m.bracket !== 'main') return false;
  const finalStage = board.matches.some((x) => x.stage === 'playoff') ? 'playoff' : 'main';
  if (m.stage !== finalStage) return false;
  const main = board.matches.filter((x) => x.stage === finalStage && x.bracket === 'main');
  const last = Math.max(...main.map((x) => x.round));
  return m.round === last && main.filter((x) => x.round === last).length === 1;
}

/**
 * 比對同一場賽事前後兩份賽程，找出剛打完的淘汰賽場次。
 * 勝方出現在後面還沒打的場次就是晉級；冠軍戰打完是奪冠；其他（排位賽、決賽圈名單還沒排出來）不播。
 */
export function findAdvances(prev: EventBoard, next: EventBoard): DisplayAdvance[] {
  const before = new Map(prev.matches.map((m) => [m.id, m]));
  const showScore = !WIN_ONLY_GAMES.includes(next.game);
  const out: DisplayAdvance[] = [];
  for (const m of next.matches) {
    const old = before.get(m.id);
    if (!old || old.status === 'done' || m.status !== 'done' || m.isBye || m.winnerEntryId === null) continue;
    if (!isKnockout(next, m)) continue;
    const side = sideOf(m, m.winnerEntryId);
    if (!side) continue;
    const winner = (side === 1 ? m.player1 : m.player2) as MatchPlayer;
    const loser = side === 1 ? m.player2 : m.player1;
    const champion = isTitleMatch(next, m);
    const dest = champion
      ? null
      : next.matches.find((x) => x.id !== m.id && x.status !== 'done' && x.bracket === m.bracket && sideOf(x, winner.entryId) !== null && (x.stage !== m.stage || x.round > m.round));
    if (!champion && !dest) continue;
    out.push({
      id: `${next.eventId}:${m.id}`,
      winnerName: winner.name,
      opponentName: loser?.name ?? '—',
      winnerScore: side === 1 ? m.score1 : m.score2,
      opponentScore: side === 1 ? m.score2 : m.score1,
      showScore,
      matchLabel: labelOf(next, m),
      nextLabel: dest ? labelOf(next, dest) : null,
      champion,
    });
  }
  return out;
}
