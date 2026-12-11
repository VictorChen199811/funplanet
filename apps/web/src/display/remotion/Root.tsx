import { Composition, Folder } from 'remotion';
import { FINISH_FRAMES, FinishScene } from './FinishScene';
import { RANK_FRAMES, RankScene } from './RankScene';
import { SAMPLE_PLAYER, SAMPLE_RANKS } from './samples';
import { VIDEO } from './theme';

/**
 * Remotion Studio 的入口：`pnpm --filter @funplanet/web remotion:studio`。
 * 投屏實際播放時用的是同一批元件，經由 @remotion/player 即時播放（見 PlayClip.tsx）。
 * Studio 裡的背景用星空底色，模擬疊在投屏上的樣子。
 */
export const RemotionRoot = () => (
  <>
    <Folder name="終結特效">
      <Composition
        id="FinishSpin"
        component={FinishScene}
        width={VIDEO.width}
        height={VIDEO.height}
        fps={VIDEO.fps}
        durationInFrames={FINISH_FRAMES}
        defaultProps={{ finish: 'spin' as const, points: 1, ...SAMPLE_PLAYER }}
      />
      <Composition
        id="FinishOver"
        component={FinishScene}
        width={VIDEO.width}
        height={VIDEO.height}
        fps={VIDEO.fps}
        durationInFrames={FINISH_FRAMES}
        defaultProps={{ finish: 'over' as const, points: 2, ...SAMPLE_PLAYER }}
      />
      <Composition
        id="FinishBurst"
        component={FinishScene}
        width={VIDEO.width}
        height={VIDEO.height}
        fps={VIDEO.fps}
        durationInFrames={FINISH_FRAMES}
        defaultProps={{ finish: 'burst' as const, points: 2, ...SAMPLE_PLAYER }}
      />
      <Composition
        id="FinishXtreme"
        component={FinishScene}
        width={VIDEO.width}
        height={VIDEO.height}
        fps={VIDEO.fps}
        durationInFrames={FINISH_FRAMES}
        defaultProps={{ finish: 'xtreme' as const, points: 3, ...SAMPLE_PLAYER }}
      />
    </Folder>
    <Folder name="排行榜">
      <Composition
        id="RankChanges"
        component={RankScene}
        width={VIDEO.width}
        height={VIDEO.height}
        fps={VIDEO.fps}
        durationInFrames={RANK_FRAMES}
        defaultProps={{ changes: SAMPLE_RANKS, title: '本季戰鬥陀螺排行榜 前 10 名' }}
      />
    </Folder>
  </>
);

