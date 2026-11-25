import type { RankingBarImage } from '@funplanet/shared';
import { motionImage } from '../lib/thumbnail';

/** 配戴中的排名條圖。版面（鋪滿、暗幕）由使用的頁面透過 className 決定；減少動態時改用靜態圖。 */
export function RankingBarEffect({ bar, className }: { bar: RankingBarImage; className?: string }) {
  const image = motionImage(bar.staticUrl, bar.animatedUrl);
  return (
    <picture className={className} aria-hidden="true">
      {image.reducedSrc && <source media="(prefers-reduced-motion: reduce)" srcSet={image.reducedSrc} />}
      <img src={image.src} alt="" onError={image.onError} />
    </picture>
  );
}
