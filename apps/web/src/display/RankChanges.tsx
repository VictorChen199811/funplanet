import type { DisplayRankChange } from '@funplanet/shared';
import { useRef, type CSSProperties } from 'react';
import { DecoAvatar, decoBar, DecoTitles } from './Decorated';
import { gsap, prefersReducedMotion, useGSAP } from './motion';
import { slotsOf } from './remotion/RankScene';
import styles from './Display.module.css';

const TOP = 10;

const medalOf = (rank: number | null) => (rank !== null && rank <= 3 ? String(rank) : undefined);

function Delta({ change }: { change: DisplayRankChange }) {
  if (change.after === null) return <span className={styles.deltaOut}>跌出前 {TOP}</span>;
  if (change.before === null) return <span className={styles.deltaNew}>新進榜</span>;
  const diff = change.before - change.after;
  if (diff > 0) return <span className={styles.deltaUp}><span aria-hidden="true">▲</span> <span className="num">{diff}</span></span>;
  if (diff < 0) return <span className={styles.deltaDown}><span aria-hidden="true">▼</span> <span className="num">{-diff}</span></span>;
  return <span className={styles.deltaSame} aria-label="名次不變">—</span>;
}

/** 一列的內容；名次與積分的數字在動畫裡由 GSAP 直接改，不經過 React 重繪 */
function RowBody({ change, rank, points }: { change: DisplayRankChange; rank: number | null; points: number }) {
  return (
    <>
      <span className={`${styles.rankNo} num`} data-rank-no="">{rank ?? '—'}</span>
      <DecoAvatar player={change} size={36} />
      <span className={styles.rankName}>
        <span className={styles.nameLine}>
          <strong>{change.name}</strong>
          {change.teamName && <span className={styles.rankTeam}>{change.teamName}</span>}
        </span>
        <DecoTitles player={change} className={styles.lineTitles} />
      </span>
      <span className={styles.rankDelta} data-delta="">
        <Delta change={change} />
      </span>
      <span className={`${styles.rankPoints} num`}>
        <span data-points="">{points}</span> 分
      </span>
    </>
  );
}

/** 播完後停在最新名次的靜態版本；升降標籤依序彈出 */
export function RankList({ changes }: { changes: DisplayRankChange[] }) {
  const root = useRef<HTMLOListElement>(null);
  const slots = slotsOf(changes);
  const shown = changes.filter((c) => slots.after.has(c.userId));
  useGSAP(
    () => {
      if (prefersReducedMotion()) return;
      gsap.from('[data-user]', { autoAlpha: 0, x: 32, duration: 0.5, ease: 'power3.out', stagger: 0.05, delay: 0.3 });
    },
    { scope: root },
  );
  return (
    <ol ref={root} className={styles.rankList} style={{ '--rows': slots.after.size } as CSSProperties}>
      {shown.map((c) => {
        const [bar, barHost] = decoBar(c);
        return (
          <li key={c.userId} className={`${styles.rankRow} ${barHost}`} data-user={c.userId} data-medal={medalOf(c.after)} style={{ '--slot': slots.after.get(c.userId) } as CSSProperties}>
            {bar}
            <RowBody change={c} rank={c.after} points={c.afterPoints} />
          </li>
        );
      })}
    </ol>
  );
}
