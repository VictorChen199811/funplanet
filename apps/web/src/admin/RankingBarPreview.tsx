import { useId } from 'react';
import styles from './RankingBars.module.css';

interface ImageView { left: number; top: number; width: number; height: number }

export function RankingBarPreview({ src, source, view }: {
  src?: string;
  source?: { width: number; height: number };
  view?: ImageView;
}) {
  const clipId = useId();
  return <div className={styles.preview} aria-label="背景版排名列預覽">
    {src && (source && view ? (
      <svg className={styles.previewImage} viewBox={`${view.left} ${view.top} ${view.width} ${view.height}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <defs><clipPath id={clipId}><rect x={view.left} y={view.top} width={view.width} height={view.height} /></clipPath></defs>
        <image href={src} width={source.width} height={source.height} clipPath={`url(#${clipId})`} />
      </svg>
    ) : <img className={styles.previewImage} src={src} alt="" />)}
    <span className={styles.previewRank}>1</span>
    <span className={styles.previewFace}>選</span>
    <span><strong>星際選手</strong><small>戰隊名</small></span>
    <span className={styles.previewPoints}>6 分</span>
  </div>;
}
