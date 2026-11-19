import type { RankingBarImage } from '@funplanet/shared';

/** 配戴中的排名條圖。版面（鋪滿、暗幕）由使用的頁面透過 className 決定；減少動態時改用靜態圖。 */
export function RankingBarEffect({ bar, className }: { bar: RankingBarImage; className?: string }) {
  return (
    <picture className={className} aria-hidden="true">
      {bar.animatedUrl && <source media="(prefers-reduced-motion: reduce)" srcSet={bar.staticUrl} />}
      <img
        src={bar.animatedUrl ?? bar.staticUrl}
        alt=""
        onError={(event) => {
          if (event.currentTarget.getAttribute('src') !== bar.staticUrl) event.currentTarget.src = bar.staticUrl;
        }}
      />
    </picture>
  );
}
