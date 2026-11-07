import type { TitleRef } from '@funplanet/shared';
import styles from './TitleBadge.module.css';

/** 顏色看種類、份量看稀有度：淡星、實心星、淡底小牌、實底白字 */
export function TitleBadge({ title, glint = false, className }: { title: TitleRef; glint?: boolean; className?: string }) {
  return (
    <span
      className={[styles.badge, glint && styles.glint, className].filter(Boolean).join(' ')}
      data-title-category={title.category}
      data-tier={title.tier}
    >
      {title.tier === 4 && <span className={styles.shine} aria-hidden="true" />}
      {title.name}
    </span>
  );
}
