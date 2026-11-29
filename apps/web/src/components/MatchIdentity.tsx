import type { MatchPlayer } from '@funplanet/shared';
import { useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router';
import { Avatar } from './Avatar';
import { TitleBadge } from './TitleBadge';
import { teamRankFrame } from './teamFrames';
import { motionImage } from '../lib/thumbnail';
import styles from './MatchIdentity.module.css';

/** Reserve the full frame footprint so decorations never cover the player name. */
/** compact：賽程卡用，名字、成就稱號、裝飾稱號各佔一行且不換行，放進固定高度的列 */
/** mirror：右側選手用，頭像放最右邊、文字靠右，和左側選手左右對稱 */
/** fit：名字、成就稱號、裝飾稱號任一行放不下時，三者一起等比縮小（最小 FIT_MIN），還放不下才截斷，不換行 */
/** linkProfile：頭像與名字連到個人頁；外層已是連結（例如後台卡片連到場次）時不可開，免得連結包連結 */
export function MatchIdentity({ player, hideBar = false, avatar = 24, compact = false, linkProfile = false, mirror = false, fit = false }: { player: MatchPlayer | null; hideBar?: boolean; avatar?: number; compact?: boolean; linkProfile?: boolean; mirror?: boolean; fit?: boolean }) {
  const textRef = useFitText(fit, player);
  if (!player) return <span className={styles.name}>待定</span>;
  const bar = hideBar ? null : player.rankingBar;
  const image = bar ? motionImage(bar.staticUrl, bar.animatedUrl) : null;
  const cls = [styles.identity, compact && styles.compact, mirror && styles.mirror, fit && styles.fit, image && styles.onBar].filter(Boolean).join(' ');
  const content = (
    <>
      {image && <picture className={styles.bar} aria-hidden="true">
        {image.reducedSrc && <source media="(prefers-reduced-motion: reduce)" srcSet={image.reducedSrc} />}
        <img src={image.src} alt="" onError={image.onError} />
      </picture>}
      <span className={styles.avatarSlot} style={{ width: avatar / 0.6, height: avatar / 0.6 }}>
        <Avatar src={player.avatarUrl ?? null} name={player.name} size={avatar} titleFrameId={player.titleFrameId} customFrameId={player.equippedFrameId} frame={teamRankFrame(player.teamFrameRank)} />
      </span>
      <span className={styles.text} ref={textRef}>
        <span className={styles.name} title={player.name}>{player.name}</span>
        {player.title && <TitleBadge title={player.title} className={styles.title} />}
        {player.decorationTitle && <TitleBadge title={player.decorationTitle} className={styles.title} />}
        {player.members && player.members.length > 0 && <span className={styles.members}>{player.members.map((m) => m.name).join('、')}</span>}
      </span>
    </>
  );
  return linkProfile && player.userId !== undefined ? (
    <Link to={`/players/${player.userId}`} className={`${cls} ${styles.profileLink}`}>{content}</Link>
  ) : (
    <span className={cls}>{content}</span>
  );
}

const FIT_MIN = 0.75;

/** 量出最寬的那一行需要多少空間，把縮放比例寫進 --fit；欄寬改變或稱號圖片載入後重算 */
function useFitText(enabled: boolean, player: MatchPlayer | null) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    const measure = () => {
      el.style.setProperty('--fit', '1');
      const room = el.clientWidth;
      const need = Math.max(0, ...Array.from(el.children, (c) => c.scrollWidth));
      const scale = need > room && need > 0 ? Math.max(FIT_MIN, Math.floor((room / need) * 100) / 100) : 1;
      el.style.setProperty('--fit', String(scale));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener('load', measure, true);
    return () => {
      observer.disconnect();
      el.removeEventListener('load', measure, true);
    };
  }, [enabled, player?.name, player?.title, player?.decorationTitle]);
  return ref;
}
