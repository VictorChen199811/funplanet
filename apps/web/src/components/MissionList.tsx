import { MISSION_REPEAT_PERIODS, type MemberMissionView } from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useApp } from '../lib/app';
import { formatDate } from '../lib/format';
import styles from '../pages/Shop.module.css';

function missionRule(m: MemberMissionView): string {
  if (m.kind === 'event_participation') {
    const cap = 'weeklyCap' in m.config ? m.config.weeklyCap : null;
    return `每完賽一場 +${m.points} 點${cap ? `，每週最多 ${cap} 點` : ''}`;
  }
  if (m.kind === 'qr_single_use') return `每掃一張任務 QR code +${m.points} 點，每張限用一次，可以重複完成`;
  if (m.kind === 'manual') return `完成後由工作人員發 +${m.points} 點`;
  if (m.kind === 'signup') return `填完選手資料就自動發 +${m.points} 點，每人一次`;
  const repeat = 'repeat' in m.config ? m.config.repeat : 'none';
  if (repeat === 'daily') return `掃描現場的任務 QR code +${m.points} 點，每天可以領一次`;
  if (repeat === 'weekly') return `掃描現場的任務 QR code +${m.points} 點，每週可以領一次`;
  if (repeat === 'monthly') return `掃描現場的任務 QR code +${m.points} 點，每月可以領一次`;
  return `掃描現場的任務 QR code +${m.points} 點，每人一次`;
}

/** 選手看到的任務分類：兩種 QR 任務都算現場掃碼 */
export const MISSION_CATEGORIES = [
  { value: 'event', label: '參賽任務' },
  { value: 'scan', label: '現場掃碼' },
  { value: 'other', label: '其他活動' },
] as const;
export type MissionCategory = (typeof MISSION_CATEGORIES)[number]['value'];

const CATEGORY_OF: Record<MemberMissionView['kind'], MissionCategory> = {
  event_participation: 'event',
  qr_scan: 'scan',
  qr_single_use: 'scan',
  signup: 'other',
  manual: 'other',
};

export function missionCategory(m: MemberMissionView): MissionCategory {
  return CATEGORY_OF[m.kind];
}

const CATEGORY_LABELS = Object.fromEntries(MISSION_CATEGORIES.map((c) => [c.value, c.label])) as Record<MissionCategory, string>;

/** 已完成的標籤與說明：重複任務是「今日已完成」，下一期還能再領 */
function doneCopy(m: MemberMissionView): { tag: string; rule: string } {
  const repeat = 'repeat' in m.config ? m.config.repeat : 'none';
  const points = `已領取 +${m.points.toLocaleString('zh-TW')} 點`;
  if (repeat === 'none') return { tag: '已完成', rule: points };
  const next = { daily: '明天', weekly: '下週', monthly: '下個月' }[repeat];
  return { tag: `${MISSION_REPEAT_PERIODS[repeat]}已完成`, rule: `${points}，${next}可以再領` };
}

function missionWindow(m: MemberMissionView): string | null {
  if (m.startsAt && m.endsAt) return `${formatDate(m.startsAt)} 至 ${formatDate(m.endsAt)}`;
  if (m.endsAt) return `至 ${formatDate(m.endsAt)} 截止`;
  if (m.startsAt) return `${formatDate(m.startsAt)} 起`;
  return null;
}

/** 註冊任務還沒領時，帶選手去填資料；沒登入的先登入 */
function SignupAction({ signedIn }: { signedIn: boolean }) {
  return (
    <p>
      <Link className="btn btn-small" to="/account?next=/shop">
        {signedIn ? '去填寫選手資料' : '登入並填寫選手資料'}
      </Link>
    </p>
  );
}

export function MissionList({ missions }: { missions: MemberMissionView[] }) {
  const { member } = useApp();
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
                {CATEGORY_LABELS[missionCategory(m)]}
                {m.completed && <span className={styles.missionDoneTag}>{doneCopy(m).tag}</span>}
              </p>
              <div className={styles.missionHead}>
                <h3 className={styles.missionName}>{m.title}</h3>
                <span className={`${styles.missionPoints} num`}>+{m.points.toLocaleString('zh-TW')}<span className={styles.missionUnit}> 點</span></span>
              </div>
              <p className={styles.missionRule}>{m.completed ? doneCopy(m).rule : missionRule(m)}</p>
              {m.description && <p className={styles.missionDesc}>{m.description}</p>}
              {!m.completed && missionWindow(m) && <p className="muted">{missionWindow(m)}</p>}
              {m.kind === 'signup' && !m.completed && !member?.profileComplete && <SignupAction signedIn={member !== null} />}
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
