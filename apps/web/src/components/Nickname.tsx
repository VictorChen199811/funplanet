import type { TitleRef } from '@funplanet/shared';
import { appearanceStyle, titleAppearance } from './titleAppearance';
import styles from './TitleIdentity.module.css';

/** 成就稱號只替名字換上專屬顏色，名字下方不再加飾帶；第五級改成類別色流向金色的漸層 */
export function Nickname({ name, title }: { name: string; title?: TitleRef | null }) {
  const appearance = titleAppearance(title);
  if (!appearance) return <span>{name}</span>;
  const apex = title && 'tier' in title && title.tier === 5;
  return <span className={apex ? styles.nicknameApex : styles.nickname} style={appearanceStyle(appearance)}>{name}</span>;
}
