import { motionImage } from '../lib/thumbnail';
import styles from './TitleIdentity.module.css';

export interface AvatarFrameAppearance {
  id: string;
  staticUrl: string;
  animatedUrl: string | null;
}

export function AvatarFrame({ frame, animated = true, titleId }: {
  frame: AvatarFrameAppearance;
  animated?: boolean;
  titleId?: string;
}) {
  const { src, reducedSrc, onError } = motionImage(frame.staticUrl, frame.animatedUrl, animated);
  return (
    <picture className={styles.frame} aria-hidden="true" data-avatar-frame={frame.id} data-title-frame={titleId}>
      {reducedSrc && <source media="(prefers-reduced-motion: reduce)" srcSet={reducedSrc} />}
      <img key={src} src={src} alt="" width={256} height={256} loading="lazy" decoding="async" onError={onError} />
    </picture>
  );
}
