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
  const src = animated && frame.animatedUrl ? frame.animatedUrl : frame.staticUrl;
  return (
    <picture className={styles.frame} aria-hidden="true" data-avatar-frame={frame.id} data-title-frame={titleId}>
      {animated && <source media="(prefers-reduced-motion: reduce)" srcSet={frame.staticUrl} />}
      <img key={src} src={src} alt="" width={256} height={256} loading="lazy" decoding="async"
        onError={(event) => {
          if (event.currentTarget.getAttribute('src') !== frame.staticUrl) event.currentTarget.src = frame.staticUrl;
        }} />
    </picture>
  );
}
