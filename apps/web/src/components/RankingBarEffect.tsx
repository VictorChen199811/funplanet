import type { RankingBarImage, WornRankingBar } from '@funplanet/shared';
import { useCarouselIndex } from '../lib/carousel';
import { motionImage } from '../lib/thumbnail';
import styles from './RankingBarEffect.module.css';

function BarPicture({ bar, className, current }: { bar: RankingBarImage; className?: string; current?: boolean }) {
  const image = motionImage(bar.staticUrl, bar.animatedUrl);
  return (
    <picture className={className} data-current={current ? '' : undefined} aria-hidden="true">
      {image.reducedSrc && <source media="(prefers-reduced-motion: reduce)" srcSet={image.reducedSrc} />}
      <img loading={current === false ? 'lazy' : undefined} src={image.src} alt="" onError={image.onError} />
    </picture>
  );
}

/** 配戴中的背景版圖，有設定輪播時自動輪流顯示。版面（鋪滿、暗幕）由使用的頁面透過 className 決定；減少動態時改用靜態圖、不輪播。 */
export function RankingBarEffect({ bar, className }: { bar: WornRankingBar; className?: string }) {
  const bars = [bar, ...(bar.carousel ?? [])];
  const index = useCarouselIndex(bars.length);
  if (bars.length === 1) return <BarPicture bar={bar} className={className} />;
  // 只放上一條（淡出）、目前這條、下一條（先載好），條數多也不會一次載入全部
  const near = new Set([index, (index + 1) % bars.length, (index - 1 + bars.length) % bars.length]);
  return (
    <span className={className} aria-hidden="true">
      <span className={styles.stack}>
        {bars.map((item, i) => near.has(i) && <BarPicture key={`${i}:${item.staticUrl}`} bar={item} className={styles.layer} current={i === index} />)}
      </span>
    </span>
  );
}
