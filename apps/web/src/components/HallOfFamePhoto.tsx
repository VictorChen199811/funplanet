import type { HallOfFameFrameDefinition } from '@funplanet/shared';
import { motionImage, thumbnailUrl } from '../lib/thumbnail';
import styles from './HallOfFamePhoto.module.css';

/**
 * 名人堂的正方形照片，外框疊在上面。
 * thumb 用在網格（480 縮圖），詳情頁用原圖；減少動態效果時外框改用靜態圖。
 */
export function HallOfFamePhoto({ photoUrl, frame, alt, thumb = false }: {
  photoUrl: string | null;
  frame: HallOfFameFrameDefinition | undefined;
  alt: string;
  thumb?: boolean;
}) {
  const overlay = frame ? motionImage(frame.staticUrl, frame.animatedUrl) : null;
  return (
    <div className={styles.photo} data-shape={frame?.shape ?? 'chamfer'}>
      {photoUrl ? (
        // 網格縮圖延後載入；詳情頁的大圖在第一屏，直接載入（放在登入證卡片裡延後載入時，Chromium 有時不繪製）
        <img className={styles.image} src={thumb ? thumbnailUrl(photoUrl) : photoUrl} alt={alt} width={1200} height={1200} loading={thumb ? 'lazy' : 'eager'} decoding={thumb ? 'async' : 'auto'} />
      ) : (
        <span className={styles.empty} role="img" aria-label={alt} />
      )}
      {overlay && (
        <picture className={styles.frame} aria-hidden="true" data-hof-frame={frame!.id}>
          {overlay.reducedSrc && <source media="(prefers-reduced-motion: reduce)" srcSet={overlay.reducedSrc} />}
          <img src={overlay.src} alt="" width={1024} height={1024} loading="lazy" decoding="async" onError={overlay.onError} />
        </picture>
      )}
    </div>
  );
}
