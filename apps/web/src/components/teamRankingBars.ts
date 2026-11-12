import type { RankingBarImage, TeamFrameRank } from '@funplanet/shared';

const TEAM_RANKING_BARS: Record<TeamFrameRank, RankingBarImage> = {
  1: { staticUrl: '/team-ranking-bars/champion-gold.png', animatedUrl: '/team-ranking-bars/champion-gold.gif' },
  2: { staticUrl: '/team-ranking-bars/runner-up-silver.png', animatedUrl: '/team-ranking-bars/runner-up-silver.gif' },
  3: { staticUrl: '/team-ranking-bars/third-place-bronze.png', animatedUrl: '/team-ranking-bars/third-place-bronze.gif' },
};

export function teamRankingBar(rank: number): RankingBarImage | undefined {
  return rank === 1 || rank === 2 || rank === 3 ? TEAM_RANKING_BARS[rank] : undefined;
}
