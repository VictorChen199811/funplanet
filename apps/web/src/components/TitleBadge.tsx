import { isUploadedTitle, type TitleRef } from '@funplanet/shared';
import { motionImage } from '../lib/thumbnail';
import styles from './TitleBadge.module.css';

/** 顏色看種類、份量看稀有度：淡星、實心星、淡底小牌、實底白字、金邊八角星。管理員稱號改顯示上傳的圖。 */
export function TitleBadge({ title, glint = false, className }: { title: TitleRef; glint?: boolean; className?: string }) {
  if (isUploadedTitle(title)) {
    const { src, reducedSrc, onError } = motionImage(title.image.staticUrl, title.image.animatedUrl);
    return (
      <picture className={[styles.plate, className].filter(Boolean).join(' ')}>
        {reducedSrc && <source media="(prefers-reduced-motion: reduce)" srcSet={reducedSrc} />}
        <img src={src} alt="稱號" onError={onError} />
      </picture>
    );
  }
  return (
    <span
      className={[styles.badge, glint && styles.glint, className].filter(Boolean).join(' ')}
      data-title-category={title.category}
      data-tier={title.tier}
    >
      {title.tier >= 4 && <span className={styles.shine} aria-hidden="true" />}
      {title.tier === 5 && <span className={styles.ring} aria-hidden="true" />}
      {title.name}
    </span>
  );
}
