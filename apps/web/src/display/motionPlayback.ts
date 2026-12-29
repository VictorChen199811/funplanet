/** iframe 內的字卡控制介面（motion/assets/bx/core.js） */
export interface BxHandle {
  tl: {
    duration: () => number;
    timeScale: (speed: number) => void;
    eventCallback: (type: 'onComplete', cb: () => void) => void;
    play: (from: number) => void;
  };
}

export const CLIPS = {
  xtreme: { file: 'index.html', label: '極限' },
  spin: { file: 'spin-finish.html', label: '轉停' },
  over: { file: 'over-finish.html', label: '擊飛' },
  burst: { file: 'burst-finish.html', label: '爆裂' },
  ranking: { file: 'ranking-update.html', label: '排行榜變化' },
  advance: { file: 'advance.html', label: '晉級', vars: { matchLabel: '八強', nextLabel: '準決賽' } },
  champion: { file: 'advance.html', label: '冠軍', vars: { matchLabel: '決賽', champion: true } },
} as const;

export type ClipId = keyof typeof CLIPS;

export function clipSeconds(id: ClipId) {
  return id === 'ranking' ? 10 : 5;
}

/** 投屏與後台預覽共用播放速度，減少動態時維持只播最後 0.9 秒。 */
export function playClip({ tl }: BxHandle, seconds: number, onDone: () => void, reduced = false) {
  const duration = tl.duration();
  tl.eventCallback('onComplete', onDone);
  tl.timeScale(reduced ? 1 : duration / seconds);
  tl.play(reduced ? Math.max(0, duration - 0.9) : 0);
}
