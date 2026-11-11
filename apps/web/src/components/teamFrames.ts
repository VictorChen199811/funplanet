import { BUILTIN_AVATAR_FRAMES, type TeamFrameRank } from '@funplanet/shared';
import type { AvatarFrameAppearance } from './AvatarFrame';

export const TEAM_RANK_FRAMES: Record<TeamFrameRank, AvatarFrameAppearance> = {
  1: BUILTIN_AVATAR_FRAMES.find((frame) => frame.id === 'team-rank-1')!,
  2: BUILTIN_AVATAR_FRAMES.find((frame) => frame.id === 'team-rank-2')!,
  3: BUILTIN_AVATAR_FRAMES.find((frame) => frame.id === 'team-rank-3')!,
};

export function teamRankFrame(rank: number | null | undefined): AvatarFrameAppearance | undefined {
  return rank === 1 || rank === 2 || rank === 3 ? TEAM_RANK_FRAMES[rank] : undefined;
}

/** 有套用、而且戰隊目前有前三名框時，頭像改用戰隊框 */
export function wornTeamFrame(teamFrame: boolean, rank: TeamFrameRank | null): AvatarFrameAppearance | undefined {
  return teamFrame ? teamRankFrame(rank) : undefined;
}
