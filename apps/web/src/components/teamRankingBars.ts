import type { RankingBarImage } from '@funplanet/shared';
import { useCallback } from 'react';
import { useApp } from '../lib/app';

/** 戰隊排行前三名的姓名條，依後台設定；停用或不是前三名時為 undefined */
export function useTeamRankingBar() {
  const bars = useApp().config.teamRankingBars;
  return useCallback((rank: number): RankingBarImage | undefined => {
    const bar = bars.find((row) => row.rank === rank && row.enabled);
    return bar ? { staticUrl: bar.staticUrl, animatedUrl: bar.animatedUrl } : undefined;
  }, [bars]);
}
