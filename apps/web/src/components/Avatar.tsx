import type { TitleRef } from '@funplanet/shared';
import { useState } from 'react';
import { AvatarFrame, type AvatarFrameAppearance } from './AvatarFrame';
import { resolveAvatarFrame, useAvatarFrames } from './avatarFrameConfig';
import styles from './Avatar.module.css';

/** 沒有圖或圖載入失敗時，改用名字第一個字 */
export function Avatar({ src, name, size = 40, title, frame, customFrameId, animated = true }: {
  src: string | null;
  name: string;
  size?: number;
  title?: TitleRef | null;
  frame?: AvatarFrameAppearance;
  customFrameId?: string | null;
  animated?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const { frames } = useAvatarFrames();
  const effectiveFrame = (customFrameId ? resolveAvatarFrame(frames, customFrameId) : undefined) ?? resolveAvatarFrame(frames, frame?.id, title?.id);
  const framed = Boolean(effectiveFrame);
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
  return framed ? (
    <span className={styles.framed} style={{ width: size, height: size }}>
      {face}
      {effectiveFrame && <AvatarFrame frame={effectiveFrame} animated={animated} titleId={effectiveFrame.id === title?.id ? title.id : undefined} />}
    </span>
  ) : face;
}
