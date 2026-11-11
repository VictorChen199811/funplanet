import type { TitleRef } from '@funplanet/shared';
import { appearanceStyle, titleAppearance } from './titleAppearance';
import styles from './TitleIdentity.module.css';

export function Nickname({ name, title, animated = true }: { name: string; title?: TitleRef | null; animated?: boolean }) {
  const appearance = titleAppearance(title);
  if (!appearance) return <span>{name}</span>;
  const staticUrl = `${appearance.assetBase}/name.png`;
  const motionUrl = `${appearance.assetBase}/name.gif`;
  return (
    <span className={styles.nickname} style={appearanceStyle(appearance)} data-nickname-title={title!.id}>
      <span>{name}</span>
      <picture className={styles.signature} aria-hidden="true">
        {animated && motionUrl && <source media="(prefers-reduced-motion: reduce)" srcSet={staticUrl} />}
        <img
          src={animated && motionUrl ? motionUrl : staticUrl}
          alt="" width={256} height={60} loading="lazy" decoding="async"
          onError={(event) => { if (event.currentTarget.getAttribute('src') !== staticUrl) event.currentTarget.src = staticUrl; }}
        />
      </picture>
    </span>
  );
}
