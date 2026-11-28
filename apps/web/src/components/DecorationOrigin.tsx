import type { DecorationOrigin, DecorationOrigins } from '@funplanet/shared';
import { Link } from 'react-router';
import { useResource } from '../lib/hooks';
import styles from './DecorationOrigin.module.css';

/** 一次查好頁面上所有裝飾的出處；鍵排序後當網址，順序不同也共用同一筆 */
export function useDecorationOrigins(keys: readonly string[]): DecorationOrigins {
  const unique = [...new Set(keys)].sort();
  const origins = useResource<DecorationOrigins>(unique.length ? `/dojo/decoration-origins?keys=${encodeURIComponent(unique.join(','))}` : null);
  return origins.data ?? {};
}

/**
 * 裝飾出處：能在商城買到的是「點數商城 · N 點」連結，直接開到商品；
 * 其他顯示出處文字，有對應頁面（賽事、稱號、戰隊排名）時也可以點。
 */
export function OriginNote({ origin, className = '' }: { origin: DecorationOrigin | undefined; className?: string }) {
  if (!origin) return null;
  const tone = origin.kind === 'shop' ? styles.shop : styles.source;
  if (!origin.href) return <span className={`${styles.note} ${tone} ${className}`}>{origin.label}</span>;
  return (
    <Link className={`${styles.note} ${tone} ${className}`} to={origin.href}>
      {origin.kind === 'shop' && <span className={styles.cart} aria-hidden="true" />}
      <span className={styles.text}>{origin.label}</span>
      <span className={styles.arrow} aria-hidden="true" />
    </Link>
  );
}
