import type { DisplayRankChange, DisplayScore } from '@funplanet/shared';
import { Player, type PlayerRef } from '@remotion/player';
import { useEffect, useRef, type ComponentType } from 'react';
import { prefersReducedMotion } from '../motion';
import { FINISH_FRAMES, FinishScene, type FinishSceneProps } from './FinishScene';
import { RANK_FRAMES, RankScene, type RankSceneProps } from './RankScene';
import { VIDEO } from './theme';

/** 減少動態時直接從接近結尾的地方播，只留最後的定格畫面 */
const REDUCED_TAIL = 45;

/** 特效跑不起來（例如電視不支援 WebGL2）時不擋住投屏，直接當作播完 */
function Skip({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    onDone();
  }, [onDone]);
  return null;
}

/**
 * 用 @remotion/player 在投屏上即時播放一段 Remotion 動畫，播完呼叫 onDone。
 * 背景透明、沒有控制列，疊在投屏畫面上面。
 */
function Clip<P extends Record<string, unknown>>({ component, inputProps, frames, onDone }: { component: ComponentType<P>; inputProps: P; frames: number; onDone: () => void }) {
  const player = useRef<PlayerRef>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const ref = player.current;
    if (!ref) return;
    const ended = () => done.current();
    ref.addEventListener('ended', ended);
    return () => ref.removeEventListener('ended', ended);
  }, []);

  return (
    <Player
      ref={player}
      component={component}
      inputProps={inputProps}
      durationInFrames={frames}
      fps={VIDEO.fps}
      compositionWidth={VIDEO.width}
      compositionHeight={VIDEO.height}
      initialFrame={prefersReducedMotion() ? Math.max(0, frames - REDUCED_TAIL) : 0}
      autoPlay
      controls={false}
      clickToPlay={false}
      spaceKeyToPlayOrPause={false}
      numberOfSharedAudioTags={0}
      errorFallback={() => <Skip onDone={() => done.current()} />}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', background: 'transparent', pointerEvents: 'none' }}
    />
  );
}

/** 有人得分時的終結特效 */
export function FinishClip({ score, onDone }: { score: DisplayScore; onDone: () => void }) {
  const props: FinishSceneProps = { finish: score.finish, name: score.name, avatarUrl: score.avatarUrl, points: score.points };
  return <Clip component={FinishScene} inputProps={props} frames={FINISH_FRAMES} onDone={onDone} />;
}

/** 賽事結束時本季排行榜前 10 名的變化 */
export function RankClip({ changes, title, onDone }: { changes: DisplayRankChange[]; title: string; onDone: () => void }) {
  const props: RankSceneProps = { changes, title };
  return <Clip component={RankScene} inputProps={props} frames={RANK_FRAMES} onDone={onDone} />;
}
