import type { StampCard } from '@funplanet/shared';
import { useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { useResource } from '../lib/hooks';
import styles from './NotificationBell.module.css';

/** 簽到表有變動（領了獎勵）時發這個事件，右上角的提示數字跟著更新 */
export const STAMP_CARD_CHANGED = 'funplanet:stamp-card-changed';

/** 右上角通知鈴鐺旁的簽到表入口；有獎勵可以領時顯示數量 */
export function StampLink({ onNavigate }: { onNavigate?: () => void }) {
  const card = useResource<StampCard>('/members/me/stamp-card');
  const { pathname, search } = useLocation();
  const here = pathname === '/shop' && new URLSearchParams(search).get('tab') === 'stamps';
  const { reload } = card;
  useEffect(() => {
    const onChange = () => void reload();
    window.addEventListener(STAMP_CARD_CHANGED, onChange);
    return () => window.removeEventListener(STAMP_CARD_CHANGED, onChange);
  }, [reload]);
  // 本月可領的，加上上個月還在補領期間的
  const ready = card.data ? card.data.tiers.filter((t) => t.claimable).length + card.data.previousUnclaimed : 0;
  return (
    <Link to="/shop?tab=stamps" className={styles.bell} aria-current={here ? 'page' : undefined} aria-label={ready > 0 ? `簽到表，${ready} 個獎勵可以領取` : '簽到表'} title="簽到表" onClick={onNavigate}>
      <svg className={styles.icon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
        <path d="M3.5 10h17M8 3v4M16 3v4M8.5 15l2.5 2.5 4.5-4.5" />
      </svg>
      {ready > 0 && (
        <span className={styles.badge} aria-hidden="true">
          {ready}
        </span>
      )}
    </Link>
  );
}
