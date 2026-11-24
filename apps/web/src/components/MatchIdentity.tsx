import type { MatchPlayer } from '@funplanet/shared';
import { Avatar } from './Avatar';
import { TitleBadge } from './TitleBadge';
import { teamRankFrame } from './teamFrames';
import styles from './MatchIdentity.module.css';

/** Reserve the full frame footprint so decorations never cover the player name. */
/** compact：賽程卡用，名字一行、稱號與裝飾稱號併成一行，每列才會同高 */
export function MatchIdentity({ player, hideBar = false, avatar = 24, compact = false }: { player: MatchPlayer | null; hideBar?: boolean; avatar?: number; compact?: boolean }) {
  if (!player) return <span className={styles.name}>待定</span>;
  const bar = hideBar ? null : player.rankingBar;
  return (
    <span className={compact ? `${styles.identity} ${styles.compact}` : styles.identity}>
      {bar && <picture className={styles.bar} aria-hidden="true">
        {bar.animatedUrl && <source media="(prefers-reduced-motion: reduce)" srcSet={bar.staticUrl} />}
        <img src={bar.animatedUrl ?? bar.staticUrl} alt="" onError={(event) => {
          if (event.currentTarget.getAttribute('src') !== bar.staticUrl) event.currentTarget.src = bar.staticUrl;
        }} />
      </picture>}
      <span className={styles.avatarSlot} style={{ width: avatar / 0.6, height: avatar / 0.6 }}>
        <Avatar src={player.avatarUrl ?? null} name={player.name} size={avatar} titleFrameId={player.titleFrameId} customFrameId={player.equippedFrameId} frame={teamRankFrame(player.teamFrameRank)} />
      </span>
      <span className={styles.text}>
        <span className={styles.name} title={player.name}>{player.name}</span>
        {compact ? (
          (player.title || player.decorationTitle) && (
            <span className={styles.badges}>
              {player.title && <TitleBadge title={player.title} className={styles.title} />}
              {player.decorationTitle && <TitleBadge title={player.decorationTitle} className={styles.title} />}
            </span>
          )
        ) : (
          <>
            {player.title && <TitleBadge title={player.title} className={styles.title} />}
            {player.decorationTitle && <TitleBadge title={player.decorationTitle} className={styles.title} />}
          </>
        )}
        {player.members && player.members.length > 0 && <span className={styles.members}>{player.members.map((m) => m.name).join('、')}</span>}
      </span>
    </span>
  );
}
