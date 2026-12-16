import { PODIUM_PICKS, podiumOdds, type MyPodiumBet, type PodiumMarket, type PodiumPlayer } from '@funplanet/shared';
import { useState } from 'react';
import styles from './BetPanel.module.css';

/** 參賽者可能有幾十位，先列押最多的前幾位 */
const FIRST_SHOWN = 8;

const points = (n: number) => n.toLocaleString('zh-TW');
/** 捨去到小數兩位；先補回浮點誤差 */
const cut = (n: number) => (Math.floor(n * 100 + 1e-6) / 100).toFixed(2);

function rangeOf(podium: PodiumMarket, player: PodiumPlayer, extra = 0) {
  return podiumOdds(player.pool + extra, podium.players.filter((p) => p.userId !== player.userId).map((p) => p.pool));
}

function oddsText(range: { min: number; max: number } | null): string {
  if (!range) return '尚無賠率';
  const [min, max] = [cut(range.min), cut(range.max)];
  return min === max ? `${min} 倍` : `${min}–${max} 倍`;
}

export function podiumPreview(podium: PodiumMarket, player: PodiumPlayer, amount: number): string {
  const range = rangeOf(podium, player, amount)!;
  if (range.max === 1) return '其他選手還沒有人押。到截止時仍沒有人猜錯，就全數退回。';
  const [min, max] = [range.min, range.max].map((odds) => points(Math.floor(amount * odds + 1e-6)));
  return `加上你這筆後的賠率是 ${oddsText(range)}，猜中預估拿回 ${min === max ? min : `${min}–${max}`} 點（含本金）。`;
}

function mineText(bet: MyPodiumBet): string {
  const placed = `你押 ${bet.name} 進前三名 ${points(bet.amount)} 點`;
  if (bet.status === 'won') return `${placed}，猜中，拿回 ${points(bet.payout)} 點。`;
  if (bet.status === 'lost') return `${placed}，未猜中。`;
  if (bet.status === 'refunded') return `${placed}，已退點。`;
  return `${placed}，等待賽事結束結算。`;
}

export function Podium({ podium, limit, canBet, onPick }: { podium: PodiumMarket; limit: number; canBet: boolean; onPick: (userId: number) => void }) {
  const [all, setAll] = useState(false);
  const placed = new Set(podium.mine.filter((b) => b.status === 'open').map((b) => b.userId));
  const offer = podium.open && canBet && !podium.own && placed.size < PODIUM_PICKS;
  const players = [...podium.players].sort((a, b) => b.pool - a.pool);
  const shown = all ? players : players.slice(0, FIRST_SHOWN);
  const settled = podium.mine.some((b) => b.status === 'won' || b.status === 'lost');

  return (
    <>
      <h3 className={styles.heading}>猜前三名</h3>
      {podium.open ? (
        <p className="muted">
          押誰會進前三名，第一場對戰開始後截止。最多押 {PODIUM_PICKS} 位，合計最多 {points(limit)} 點。賠率是範圍，要看另外兩位前三名是誰。
        </p>
      ) : (
        !settled && podium.players.length > 0 && <p className="muted">已截止下注。</p>
      )}
      {podium.own && <p className="notice">你或自家小孩參加這場賽事，不能猜前三名。</p>}
      {podium.open && players.length === 0 && <p className="muted">還沒有選手報到。選手報到後會出現在這裡。</p>}
      {podium.mine.map((b) => (
        <p key={b.id} className={styles.mine}>
          {mineText(b)}
        </p>
      ))}
      {!settled && shown.length > 0 && (
        <ul className={styles.players}>
          {shown.map((p) => (
            <li key={p.userId} className={styles.player}>
              <div className={styles.who}>
                <span className={styles.name}>{p.name}</span>
                <span className="muted num">已押 {points(p.pool)} 點</span>
              </div>
              <strong className="num">{oddsText(rangeOf(podium, p))}</strong>
              {offer &&
                (placed.has(p.userId) ? (
                  <span className="muted">已押</span>
                ) : (
                  <button type="button" className="btn btn-outline" aria-label={`押 ${p.name} 進前三名`} onClick={() => onPick(p.userId)}>
                    押這位
                  </button>
                ))}
            </li>
          ))}
        </ul>
      )}
      {!settled && players.length > FIRST_SHOWN && !all && (
        <button type="button" className={`btn btn-outline ${styles.more}`} onClick={() => setAll(true)}>
          顯示全部 {players.length} 位
        </button>
      )}
    </>
  );
}
