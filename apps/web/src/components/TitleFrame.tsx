import type { TitleRef } from '@funplanet/shared';
import { titleAppearance } from './titleAppearance';
import styles from './TitleIdentity.module.css';

export function TitleFrame({ title, animated = true }: { title: TitleRef; animated?: boolean }) {
  const appearance = titleAppearance(title);
  if (!appearance) return null;
  return (
    <picture className={styles.frame} aria-hidden="true" data-title-frame={title.id}>
      {animated && <source media="(prefers-reduced-motion: reduce)" srcSet={`${appearance.assetBase}/frame.png`} />}
      <img
        src={`${appearance.assetBase}/frame.${animated ? 'gif' : 'png'}`}
        alt="" width={256} height={256} loading="lazy" decoding="async"
        onError={(event) => { if (event.currentTarget.src.endsWith('.gif')) event.currentTarget.src = `${appearance.assetBase}/frame.png`; }}
      />
    </picture>
  );
}
