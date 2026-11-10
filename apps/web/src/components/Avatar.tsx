import type { TitleRef } from '@funplanet/shared';
import { useState } from 'react';
import { TitleFrame } from './TitleFrame';
import { titleAppearance } from './titleAppearance';
import styles from './Avatar.module.css';

/** 沒有圖或圖載入失敗時，改用名字第一個字 */
export function Avatar({ src, name, size = 40, title, animated = true }: {
  src: string | null;
  name: string;
  size?: number;
  title?: TitleRef | null;
  animated?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const framed = Boolean(titleAppearance(title));
  const faceSize = framed ? Math.round(size * 0.7) : size;
  const style = { width: faceSize, height: faceSize, fontSize: Math.round(faceSize * 0.42) };
  const face = src && failed !== src ? (
    <img
      className={styles.avatar}
      style={style}
      src={src}
      alt=""
      width={faceSize}
      height={faceSize}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(src)}
    />
  ) : (
    <span className={styles.initial} style={style} aria-hidden="true">
      {Array.from(name.trim())[0] ?? '?'}
    </span>
  );
  return framed && title ? (
    <span className={styles.framed} style={{ width: size, height: size }}>
      {face}
      <TitleFrame title={title} animated={animated} />
    </span>
  ) : face;
}
