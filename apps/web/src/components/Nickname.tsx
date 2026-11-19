import type { TitleRef } from '@funplanet/shared';
import { appearanceStyle, titleAppearance } from './titleAppearance';
import styles from './TitleIdentity.module.css';

/** 成就稱號只替名字換上專屬顏色，名字下方不再加飾帶 */
export function Nickname({ name, title }: { name: string; title?: TitleRef | null }) {
  const appearance = titleAppearance(title);
  if (!appearance) return <span>{name}</span>;
  return <span className={styles.nickname} style={appearanceStyle(appearance)}>{name}</span>;
}
