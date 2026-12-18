import { PODIUM_MIN_ODDS, PODIUM_PICKS, podiumOdds, type MyPodiumBet, type PodiumMarket, type PodiumPlayer } from '@funplanet/shared';
import { useState } from 'react';
import styles from './BetPanel.module.css';
import { Explain } from './Explain';

/** 參賽者可能有幾十位，先列押最多的前幾位 */
const FIRST_SHOWN = 8;

const points = (n: number) => n.toLocaleString('zh-TW');
/** 捨去到小數兩位；先補回浮點誤差 */
const cut = (n: number) => (Math.floor(n * 100 + 1e-6) / 100).toFixed(2);

function rangeOf(podium: PodiumMarket, player: PodiumPlayer, extra = 0) {
  return podiumOdds(player.pool + extra, podium.players.filter((p) => p.userId !== player.userId).map((p) => p.pool));
}

function oddsText(range: { min: number; max: number } | null): string {
  if (!range) return `至少 ${PODIUM_MIN_ODDS} 倍`;
  const [min, max] = [cut(range.min), cut(range.max)];
  return min === max ? `${min} 倍` : `${min}–${max} 倍`;
}

export function podiumPreview(podium: PodiumMarket, player: PodiumPlayer, amount: number): string {
  const range = rangeOf(podium, player, amount)!;
  const [min, max] = [range.min, range.max].map((odds) => points(Math.floor(amount * odds + 1e-6)));
  return `加上你這筆後的倍數是 ${oddsText(range)}，猜中預估拿回 ${min === max ? min : `${min}–${max}`} 點（含本金）。`;
}

function mineText(bet: MyPodiumBet): string {
  const placed = `你猜 ${bet.name} 進前三名，投入 ${points(bet.amount)} 點`;
  if (bet.status === 'won') return `${placed}，猜中，拿回 ${points(bet.payout)} 點。`;
  if (bet.status === 'lost') return `${placed}，未猜中。`;
  if (bet.status === 'refunded') return `${placed}，已退點。`;
  return `${placed}，等待賽事結束結算。`;
}

export function Podium({ podium, query, limit, canBet, onPick }: { podium: PodiumMarket; /** 只列名稱符合的選手；賠率仍依全部選手計算 */ query: string; limit: number; canBet: boolean; onPick: (userId: number) => void }) {
  const [all, setAll] = useState(false);
  const placed = new Set(podium.mine.filter((b) => b.status === 'open').map((b) => b.userId));
  const offer = podium.open && canBet && placed.size < PODIUM_PICKS;
  const players = [...podium.players].sort((a, b) => b.pool - a.pool);
  const q = query.trim().toLowerCase();
  const shown = all || q ? players.filter((p) => p.name.toLowerCase().includes(q)) : players.slice(0, FIRST_SHOWN);
  const settled = podium.mine.some((b) => b.status === 'won' || b.status === 'lost');

  return (
    <>
      {podium.open ? (
        <Explain title="猜前三名" heading={<h3 className={styles.heading}>猜前三名</h3>}>
          猜誰會進前三名，第一場對戰開始後截止。最多猜 {PODIUM_PICKS} 位，合計最多 {points(limit)} 點。倍數至少 {PODIUM_MIN_ODDS} 倍（含本金），是範圍，要看另外兩位前三名是誰。
        </Explain>
      ) : (
        <h3 className={styles.heading}>猜前三名</h3>
      )}
      {!podium.open && !settled && podium.players.length > 0 && <p className="muted">已截止。</p>}
      {podium.open && players.length === 0 && <p className="muted">還沒有選手報到。選手報到後會出現在這裡。</p>}
      {podium.mine.map((b) => (
        <p key={b.id} className={styles.mine}>
          {mineText(b)}
        </p>
      ))}
      {!settled && players.length > 0 && shown.length === 0 && <p className="muted">找不到「{query.trim()}」這位選手。</p>}
      {!settled && shown.length > 0 && (
        <ul className={styles.players}>
          {shown.map((p) => (
            <li key={p.userId} className={styles.player}>
              <div className={styles.who}>
                <span className={styles.name}>{p.name}</span>
                <span className="muted num">已投入 {points(p.pool)} 點</span>
              </div>
              <strong className="num">{oddsText(rangeOf(podium, p))}</strong>
              {offer &&
                (placed.has(p.userId) ? (
                  <span className="muted">已猜</span>
                ) : (
                  <button type="button" className="btn btn-outline" aria-label={`猜 ${p.name} 進前三名`} onClick={() => onPick(p.userId)}>
                    猜這位
                  </button>
                ))}
            </li>
          ))}
        </ul>
      )}
      {!settled && players.length > FIRST_SHOWN && !all && !q && (
        <button type="button" className={`btn btn-outline ${styles.more}`} onClick={() => setAll(true)}>
          顯示全部 {players.length} 位
        </button>
      )}
    </>
  );
}
