import type { DisplayDecoration } from '@funplanet/shared';
import type { ReactElement } from 'react';
import { Avatar } from '../components/Avatar';
import { RankingBarEffect } from '../components/RankingBarEffect';
import { TitleBadge } from '../components/TitleBadge';
import { teamRankFrame } from '../components/teamFrames';
import styles from './Decorated.module.css';

/**
 * 投屏上的選手裝飾：和前台對戰卡（MatchIdentity）同一套頭像框、稱號與背景版。
 * 報到名單、冠亞戰大卡、本場名次、排行榜變化都用這幾個元件，裝飾才會一致。
 */
export type DecoratedPlayer = DisplayDecoration & { name: string; avatarUrl?: string | null };

/** 頭像加上成就框、自訂框與戰隊框；頭像框畫在臉的 1 / 0.6 大小，先把空間留好，框才不會蓋到名字 */
export function DecoAvatar({ player, size }: { player: DecoratedPlayer | null; size: number }) {
  return (
    <span className={styles.slot} style={{ width: size / 0.6, height: size / 0.6 }}>
      <Avatar
        src={player?.avatarUrl ?? null}
        name={player?.name ?? '待定'}
        size={size}
        animated={false}
        titleFrameId={player?.titleFrameId}
        customFrameId={player?.equippedFrameId}
        frame={teamRankFrame(player?.teamFrameRank)}
      />
    </span>
  );
}

/** 配戴中的成就稱號與裝飾稱號；都沒有時不佔位置 */
export function DecoTitles({ player, className }: { player: DecoratedPlayer | null; className?: string }) {
  if (!player?.title && !player?.decorationTitle) return null;
  return (
    <span className={[styles.titles, className].filter(Boolean).join(' ')}>
      {player.title && <TitleBadge title={player.title} className={styles.title} />}
      {player.decorationTitle && <TitleBadge title={player.decorationTitle} className={styles.title} />}
    </span>
  );
}

/**
 * 背景版：鋪滿所在的容器（容器要加 barHost），疊一層左深右淡的暗幕，文字改白字。
 * 回傳 [背景版元素, 容器要加的 class]。
 */
export function decoBar(player: DecoratedPlayer | null): [ReactElement | null, string] {
  const bar = player?.rankingBar;
  if (!bar) return [null, ''];
  return [<RankingBarEffect key="bar" bar={bar} className={styles.bar} />, styles.barHost!];
}
