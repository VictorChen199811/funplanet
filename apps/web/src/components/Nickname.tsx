import type { TitleRef } from '@funplanet/shared';
import { appearanceStyle, titleAppearance } from './titleAppearance';
import styles from './TitleIdentity.module.css';

export function Nickname({ name, title, animated = true }: { name: string; title?: TitleRef | null; animated?: boolean }) {
  const appearance = titleAppearance(title);
  if (!appearance || !title) return <span>{name}</span>;
  return (
    <span className={styles.nickname} style={appearanceStyle(appearance)} data-nickname-title={title.id}>
      <span>{name}</span>
      <picture className={styles.signature} aria-hidden="true">
        {animated && <source media="(prefers-reduced-motion: reduce)" srcSet={`${appearance.assetBase}/name.png`} />}
        <img
          src={`${appearance.assetBase}/name.${animated ? 'gif' : 'png'}`}
          alt="" width={256} height={60} loading="lazy" decoding="async"
          onError={(event) => { if (event.currentTarget.src.endsWith('.gif')) event.currentTarget.src = `${appearance.assetBase}/name.png`; }}
        />
      </picture>
    </span>
  );
}
