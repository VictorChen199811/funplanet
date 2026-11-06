import { useState } from 'react';
import styles from './Avatar.module.css';

/** 沒有圖或圖載入失敗時，改用名字第一個字 */
export function Avatar({ src, name, size = 40 }: { src: string | null; name: string; size?: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  const style = { width: size, height: size, fontSize: Math.round(size * 0.42) };
  if (src && failed !== src) {
    return (
      <img
        className={styles.avatar}
        style={style}
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(src)}
      />
    );
  }
  return (
    <span className={styles.initial} style={style} aria-hidden="true">
      {Array.from(name.trim())[0] ?? '?'}
    </span>
  );
}
