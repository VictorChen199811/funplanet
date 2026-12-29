import { createContext, useCallback, useEffect, useRef, useState } from 'react';
import voiceUrl from './announcer.mp3';
import { clipSeconds, type ClipId } from './motionPlayback';

// 40 秒合輯中每張字卡的起點。音效與英文播報已按動畫時間混好，從第 0 格同步播放。
const offsets: Record<ClipId, number> = {
  spin: 0,
  over: 5,
  burst: 10,
  xtreme: 15,
  advance: 20,
  champion: 25,
  ranking: 30,
};

export type Announce = (id: ClipId) => (() => void) | undefined;
export const Announcer = createContext<Announce>(() => undefined);

export function useAnnouncer() {
  const audio = useRef<AudioContext | null>(null);
  const buffer = useRef<Promise<AudioBuffer | null> | null>(null);
  const active = useRef<(() => void) | null>(null);
  const [running, setRunning] = useState(false);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    if (!window.AudioContext) return;
    const ctx = new AudioContext();
    audio.current = ctx;
    const sync = () => setRunning(ctx.state === 'running');
    sync();
    ctx.onstatechange = sync;
    const controller = new AbortController();
    buffer.current = fetch(voiceUrl, { signal: controller.signal })
      .then((r) => r.arrayBuffer())
      .then((data) => ctx.decodeAudioData(data))
      .catch(() => null);
    return () => {
      controller.abort();
      ctx.onstatechange = null;
      audio.current = null;
      void ctx.close();
    };
  }, []);

  // 需要使用者操作才能播放聲音的瀏覽器，在按下播放或全螢幕時解鎖。
  const enable = () => {
    setMuted(false);
    void audio.current?.resume().catch(() => undefined);
  };
  const mute = () => {
    setMuted(true);
    active.current?.();
  };

  const announce = useCallback<Announce>((id) => {
    const ctx = audio.current;
    if (muted || !ctx || ctx.state !== 'running') return;
    active.current?.();
    const source = ctx.createBufferSource();
    const stop = () => {
      if (active.current !== stop) return;
      active.current = null;
      if (source.buffer) source.stop();
      source.disconnect();
    };
    active.current = stop;
    const start = ctx.currentTime;
    void buffer.current?.then((data) => {
      if (!data || active.current !== stop || ctx.state !== 'running') return;
      // 第一次解碼若稍晚，跳過已經播過的時間，讓金屬撞擊仍對準畫面閃光。
      const elapsed = ctx.currentTime - start;
      if (elapsed > 0.5) return;
      source.buffer = data;
      source.connect(ctx.destination);
      source.start(0, offsets[id] + elapsed, clipSeconds(id) - elapsed);
    });
    return stop;
  }, [muted]);

  return { announce, running, muted, enable, mute };
}
