import type { MemberMissionView } from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import { formatDate } from '../lib/format';
import styles from '../pages/Shop.module.css';

function missionRule(m: MemberMissionView): string {
  if (m.kind === 'event_participation') {
    const cap = 'weeklyCap' in m.config ? m.config.weeklyCap : null;
    return `每完賽一場 +${m.points} 點${cap ? `，每週最多 ${cap} 點` : ''}`;
  }
  if (m.kind === 'qr_single_use') return `每掃一張任務 QR code +${m.points} 點，每張限用一次，可以重複完成`;
  return `掃描現場的任務 QR code +${m.points} 點，每人一次`;
}

function missionWindow(m: MemberMissionView): string | null {
  if (m.startsAt && m.endsAt) return `${formatDate(m.startsAt)} 至 ${formatDate(m.endsAt)}`;
  if (m.endsAt) return `至 ${formatDate(m.endsAt)} 截止`;
  if (m.startsAt) return `${formatDate(m.startsAt)} 起`;
  return null;
}

export function MissionList({ missions }: { missions: MemberMissionView[] }) {
  const [zoomed, setZoomed] = useState<MemberMissionView | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (zoomed && !dialog.open) dialog.showModal();
    if (!zoomed && dialog.open) dialog.close();
  }, [zoomed]);

  return (
    <>
      <ul className={styles.missions}>
        {missions.map((m) => (
          <li key={m.id} className={`${styles.mission}${m.imageUrl ? ` ${styles.missionWithImage}` : ''}${m.completed ? ` ${styles.missionDone}` : ''}`}>
            {m.imageUrl && (
              <button type="button" className={styles.missionImage} aria-haspopup="dialog" aria-label={`放大「${m.title}」的圖片`} onClick={() => setZoomed(m)}>
                <img src={m.imageUrl} alt="" loading="lazy" />
              </button>
            )}
            <div className={styles.missionCopy}>
              <p className={styles.missionKind}>
                {m.kind === 'event_participation' ? '參賽任務' : '現場掃碼'}
                {m.completed && <span className={styles.missionDoneTag}>已完成</span>}
              </p>
              <div className={styles.missionHead}>
                <h3 className={styles.missionName}>{m.title}</h3>
                <span className={`${styles.missionPoints} num`}>+{m.points.toLocaleString('zh-TW')}<span className={styles.missionUnit}> 點</span></span>
              </div>
              <p className={styles.missionRule}>{m.completed ? `已領取 +${m.points.toLocaleString('zh-TW')} 點` : missionRule(m)}</p>
              {m.description && <p className={styles.missionDesc}>{m.description}</p>}
              {!m.completed && missionWindow(m) && <p className="muted">{missionWindow(m)}</p>}
            </div>
          </li>
        ))}
      </ul>
      <dialog
        ref={dialogRef}
        className={styles.viewer}
        aria-label={zoomed ? `「${zoomed.title}」的圖片` : '任務圖片'}
        onClose={() => setZoomed(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) setZoomed(null);
        }}
      >
        {zoomed?.imageUrl && (
          <button type="button" className={styles.viewerImage} aria-label="關閉放大圖片" onClick={() => setZoomed(null)}>
            <img src={zoomed.imageUrl} alt="" />
          </button>
        )}
        <form method="dialog" className={styles.viewerBar}>
          <button type="submit" className="btn btn-small">
            關閉
          </button>
        </form>
      </dialog>
    </>
  );
}
