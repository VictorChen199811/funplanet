import type { FinishType } from '@funplanet/shared';
import type { ReactNode } from 'react';
import { AbsoluteFill, Easing, Img, Interactive, interpolate, random, useCurrentFrame, useVideoConfig } from 'remotion';
import { alpha, CHAMFER, COSMOS, FINISH_COLORS, FONT, WIDE } from './theme';

/** 3.2 秒：特效、字、選手資訊進場，停一下，最後 0.33 秒淡出 */
export const FINISH_FRAMES = 96;

// Remotion 的 props 必須能當成 Record<string, unknown>，所以用 type 而不是 interface
export type FinishSceneProps = {
  finish: FinishType;
  name: string;
  avatarUrl: string | null;
  points: number;
};

/** 投屏上的稱呼：轉停／擊飛／爆裂／極限 */
const FINISH_TEXT: Record<FinishType, { en: string; zh: string }> = {
  spin: { en: 'Spin Finish', zh: '轉停' },
  over: { en: 'Over Finish', zh: '擊飛' },
  burst: { en: 'Burst Finish', zh: '爆裂' },
  xtreme: { en: 'Xtreme Finish', zh: '極限' },
};

/** 字在第幾格進場：極限最晚、最重 */
const TEXT_AT: Record<FinishType, number> = { spin: 15, over: 14, burst: 14, xtreme: 21 };

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

/** 特效的中心點（陀螺的位置）：畫面正中偏上 */
const CENTER = { x: 640, y: 236 };
const SHARDS = 18;
const STREAKS = 7;
const SLASHES = 3;

/* ---------- 共用 ---------- */

/** 最後幾格整個淡出；只有這一層跟著每一格重繪 */
const FadeOut = ({ children }: { children: ReactNode }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  return (
    <AbsoluteFill style={{ opacity: interpolate(frame, [durationInFrames - 10, durationInFrames - 1], [1, 0], { ...clamp, easing: Easing.bezier(0.55, 0, 1, 0.45) }) }}>
      {children}
    </AbsoluteFill>
  );
};

/** 暗下來的背景，中央透出代表色 */
const Scrim = ({ finish }: { finish: FinishType }) => {
  const frame = useCurrentFrame();
  const color = FINISH_COLORS[finish].main;
  return (
    <AbsoluteFill
      style={{
        opacity: interpolate(frame, [0, 7], [0, 1], clamp),
        background: `radial-gradient(circle at 50% 33%, ${alpha(color, 0.24)}, transparent 60%), ${alpha(COSMOS.void, 0.84)}`,
      }}
    />
  );
};

/** 畫面震動：擊飛橫向甩、爆裂一縮一放、極限最大 */
const Shake = ({ finish, children }: { finish: FinishType; children: ReactNode }) => {
  const frame = useCurrentFrame();
  const start = { spin: Infinity, over: 9, burst: 8, xtreme: 16 }[finish];
  const amp = { spin: 0, over: 14, burst: 0, xtreme: 18 }[finish];
  const t = frame - start;
  const decay = interpolate(t, [0, 16], [1, 0], clamp);
  const wave = t >= 0 ? Math.sin(t * 2.4) * amp * decay : 0;
  return (
    <AbsoluteFill
      style={{
        translate: `${wave}px ${finish === 'xtreme' ? -wave * 0.55 : 0}px`,
        scale: finish === 'burst' && t >= 0 ? 1 + Math.abs(Math.sin(t * 1.6)) * 0.03 * decay : 1,
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

/* ---------- 陀螺 ---------- */

/** 陀螺：代表色的鋸齒外圈、半透明盤面、發光的核心 */
const TopBody = ({ finish }: { finish: FinishType }) => {
  const { main, soft } = FINISH_COLORS[finish];
  return (
    <div style={{ position: 'relative', width: 160, height: 160 }}>
      <svg width={160} height={160} viewBox="0 0 160 160" style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
        <defs>
          <radialGradient id={`plate-${finish}`}>
            <stop offset="0%" stopColor={alpha(main, 0.45)} />
            <stop offset="100%" stopColor={alpha(main, 0)} />
          </radialGradient>
        </defs>
        <circle cx={80} cy={80} r={74} fill={`url(#plate-${finish})`} stroke={main} strokeWidth={8} strokeDasharray="16 10" />
        <circle cx={80} cy={80} r={52} fill="none" stroke={alpha(soft, 0.5)} strokeWidth={2} strokeDasharray="4 8" />
      </svg>
      {/* 發光的核心：用陰影做光暈。Remotion 的 glow() 需要瀏覽器支援 HTML-in-canvas，電視上看不到 */}
      <div
        style={{
          position: 'absolute',
          left: 54,
          top: 54,
          width: 52,
          height: 52,
          borderRadius: '50%',
          background: soft,
          boxShadow: `0 0 18px ${main}, 0 0 44px ${alpha(main, 0.7)}`,
        }}
      />
    </div>
  );
};

/** 依終結方式決定陀螺怎麼動 */
const Top = ({ finish }: { finish: FinishType }) => {
  const frame = useCurrentFrame();
  const spin = finish === 'spin';
  const over = finish === 'over';
  // 爆裂、極限：先脹大再碎掉
  const breakAt = finish === 'xtreme' ? 9 : 8;
  const breaks = finish === 'burst' || finish === 'xtreme';

  const wobble = spin && frame > 54 ? Math.sin((frame - 54) * 1.3) * 8 * interpolate(frame, [54, 70], [1, 0], clamp) : 0;
  return (
    <Interactive.Div
      name="陀螺"
      style={{
        position: 'absolute',
        left: CENTER.x - 80,
        top: CENTER.y - 80,
        opacity: breaks ? interpolate(frame, [breakAt, breakAt + 4], [1, 0], clamp) : spin ? interpolate(frame, [0, 6], [0, 1], clamp) : 1,
        scale: spin
          ? interpolate(frame, [0, 10], [0.4, 1], { ...clamp, easing: Easing.spring({ damping: 12 }), output: 'perceptual-scale' })
          : over
            ? interpolate(frame, [9, 36], [1, 0.6], { ...clamp, output: 'perceptual-scale' })
            : interpolate(frame, [0, breakAt, breakAt + 4], [1, 1.25, 0.2], { ...clamp, output: 'perceptual-scale' }),
        translate: over ? interpolate(frame, [9, 36], ['-40px 0px', '900px -260px'], { ...clamp, easing: Easing.bezier(0.55, 0, 1, 0.45) }) : '0px 0px',
        rotate: spin
          ? `${interpolate(frame, [0, 54], [0, 1440], { ...clamp, easing: Easing.bezier(0.16, 1, 0.3, 1) }) + wobble}deg`
          : over
            ? interpolate(frame, [9, 36], ['0deg', '540deg'], { ...clamp, easing: Easing.bezier(0.55, 0, 1, 0.45) })
            : `${frame * 24}deg`,
      }}
    >
      <TopBody finish={finish} />
    </Interactive.Div>
  );
};

/* ---------- 各終結方式的特效 ---------- */

/** 轉停：停下來時一圈圈往外擴散的波紋 */
const Ripples = ({ finish }: { finish: FinishType }) => {
  const frame = useCurrentFrame();
  const color = FINISH_COLORS[finish].main;
  return (
    <>
      {[0, 1, 2].map((i) => {
        const start = 6 + i * 8;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: CENTER.x - 96,
              top: CENTER.y - 96,
              width: 192,
              height: 192,
              borderRadius: '50%',
              border: `2px solid ${color}`,
              opacity: interpolate(frame, [start, start + 36], [0.9, 0], clamp),
              scale: interpolate(frame, [start, start + 36], [0.6, 1.9], { ...clamp, easing: Easing.bezier(0.16, 1, 0.3, 1), output: 'perceptual-scale' }),
            }}
          />
        );
      })}
    </>
  );
};

/** 擊飛：陀螺飛走時從中心往右上拉長的速度線 */
const Streaks = ({ finish }: { finish: FinishType }) => {
  const frame = useCurrentFrame();
  const color = FINISH_COLORS[finish].main;
  return (
    <>
      {Array.from({ length: STREAKS }, (_, i) => {
        const start = 13 + i;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: CENTER.x - 120,
              top: CENTER.y - 60 + i * 20,
              width: 960,
              height: 2,
              background: `linear-gradient(90deg, transparent, ${color})`,
              transformOrigin: 'left center',
              rotate: '-16deg',
              scale: `${interpolate(frame, [start, start + 21], [0, 1], { ...clamp, easing: Easing.bezier(0.16, 1, 0.3, 1) })} 1`,
              opacity: interpolate(frame, [start, start + 21], [1, 0], clamp),
            }}
          />
        );
      })}
    </>
  );
};

/** 爆裂、極限：中心一閃、碎片往四面八方炸開；at 是開始的那一格 */
const Explosion = ({ finish, at, flash }: { finish: FinishType; at: number; flash: number }) => {
  const frame = useCurrentFrame();
  const { main, soft } = FINISH_COLORS[finish];
  const t = frame - at;
  return (
    <>
      <div
        style={{
          position: 'absolute',
          left: CENTER.x - 64,
          top: CENTER.y - 64,
          width: 128,
          height: 128,
          borderRadius: '50%',
          background: `radial-gradient(circle, ${soft}, ${alpha(main, 0.4)} 45%, transparent 70%)`,
          opacity: interpolate(t, [0, 3, 21], [0, 1, 0], clamp),
          scale: interpolate(t, [0, 21], [0, flash], { ...clamp, easing: Easing.bezier(0.16, 1, 0.3, 1), output: 'perceptual-scale' }),
        }}
      />
      {Array.from({ length: SHARDS }, (_, i) => {
        const angle = (360 / SHARDS) * i + (random(`${finish}-angle-${i}`) - 0.5) * 16;
        const distance = 320 + random(`${finish}-distance-${i}`) * 300;
        const spinBy = (random(`${finish}-spin-${i}`) - 0.5) * 240;
        const rad = (angle * Math.PI) / 180;
        const out = interpolate(t, [0, 33], [0, 1], { ...clamp, easing: Easing.bezier(0.16, 1, 0.3, 1) });
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: CENTER.x,
              top: CENTER.y - 8,
              width: 96,
              height: 16,
              background: `linear-gradient(90deg, ${soft}, ${main})`,
              clipPath: 'polygon(0 50%, 30% 0, 100% 50%, 30% 100%)',
              transformOrigin: 'left center',
              opacity: t < 0 ? 0 : interpolate(t, [0, 33], [1, 0], clamp),
              translate: `${Math.cos(rad) * distance * out}px ${Math.sin(rad) * distance * out}px`,
              rotate: `${angle + spinBy * out}deg`,
              scale: interpolate(t, [0, 33], [1, 0.4], clamp),
            }}
          />
        );
      })}
    </>
  );
};

/** 極限：三道斜光掃過畫面 */
const Slashes = () => {
  const frame = useCurrentFrame();
  return (
    <>
      {Array.from({ length: SLASHES }, (_, i) => {
        const start = i * 4;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: -320,
              top: 170 + i * 130,
              width: 1920,
              height: 24,
              background: `linear-gradient(90deg, transparent, ${COSMOS.stellarSoft} 45%, ${COSMOS.stellar} 55%, transparent)`,
              transform: `skewY(-12deg) translateX(${interpolate(frame, [start, start + 14], [-160, 160], { ...clamp, easing: Easing.bezier(0.7, 0, 0.84, 0) })}%)`,
              opacity: interpolate(frame, [start, start + 2, start + 12, start + 14], [0, 1, 1, 0], clamp),
            }}
          />
        );
      })}
    </>
  );
};

/** 極限：金色光從左上、右下兩個角落湧進來再退去（代替需要 WebGL 的 lightLeak） */
const GoldLeak = () => {
  const frame = useCurrentFrame();
  const glowIn = interpolate(frame, [14, 34, 62, 80], [0, 1, 1, 0], { ...clamp, easing: Easing.bezier(0.33, 1, 0.68, 1) });
  return (
    <AbsoluteFill style={{ mixBlendMode: 'screen', opacity: glowIn * 0.9 }}>
      <AbsoluteFill
        style={{
          background: `radial-gradient(ellipse 55% 60% at 0% 0%, ${alpha(COSMOS.stellar, 0.75)}, transparent 70%)`,
          translate: interpolate(frame, [14, 80], ['-120px -80px', '40px 20px'], clamp),
        }}
      />
      <AbsoluteFill
        style={{
          background: `radial-gradient(ellipse 50% 55% at 100% 100%, ${alpha(COSMOS.stellarSoft, 0.6)}, transparent 70%)`,
          translate: interpolate(frame, [14, 80], ['120px 80px', '-40px -20px'], clamp),
        }}
      />
    </AbsoluteFill>
  );
};

/* ---------- 字與選手 ---------- */

const Headline = ({ finish, points }: { finish: FinishType; points: number }) => {
  const frame = useCurrentFrame();
  const { main, soft } = FINISH_COLORS[finish];
  const at = TEXT_AT[finish];
  const heavy = finish === 'xtreme';
  const text = FINISH_TEXT[finish];
  return (
    <Interactive.Div
      name="終結方式"
      style={{
        position: 'absolute',
        top: 360,
        left: 0,
        right: 0,
        display: 'grid',
        justifyItems: 'center',
        gap: 8,
        opacity: interpolate(frame, [at, at + (heavy ? 4 : 8)], [0, 1], clamp),
        scale: heavy
          ? interpolate(frame, [at, at + 10], [2.6, 1], { ...clamp, easing: Easing.bezier(0.7, 0, 0.84, 0), output: 'perceptual-scale' })
          : interpolate(frame, [at, at + 15], [1.4, 1], { ...clamp, easing: Easing.spring({ damping: 11 }), output: 'perceptual-scale' }),
        translate: heavy ? '0px 0px' : interpolate(frame, [at, at + 15], ['0px 24px', '0px 0px'], { ...clamp, easing: Easing.spring({ damping: 11 }) }),
      }}
    >
      <p style={{ ...WIDE, margin: 0, fontSize: 96, lineHeight: 0.92, color: main, textShadow: `0 2px 36px ${alpha(main, 0.45)}`, whiteSpace: 'nowrap' }}>{text.en}</p>
      <p style={{ margin: 0, display: 'flex', alignItems: 'baseline', gap: 16, fontFamily: FONT, fontSize: 44, fontWeight: 600, letterSpacing: '0.2em', color: COSMOS.starlight }}>
        {text.zh}
        <span style={{ ...WIDE, fontSize: 44, letterSpacing: 0, color: soft }}>+{points}</span>
      </p>
    </Interactive.Div>
  );
};

const Who = ({ finish, name, avatarUrl }: { finish: FinishType; name: string; avatarUrl: string | null }) => {
  const frame = useCurrentFrame();
  const at = TEXT_AT[finish] + 9;
  const color = FINISH_COLORS[finish].main;
  return (
    <Interactive.Div
      name="得分選手"
      style={{
        position: 'absolute',
        top: 560,
        left: '50%',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '8px 24px',
        border: `1.5px solid ${alpha(color, 0.6)}`,
        background: COSMOS.plate,
        clipPath: CHAMFER,
        fontFamily: FONT,
        fontSize: 30,
        fontWeight: 600,
        color: COSMOS.starlight,
        opacity: interpolate(frame, [at, at + 12], [0, 1], clamp),
        translate: interpolate(frame, [at, at + 12], ['-50% 16px', '-50% 0px'], { ...clamp, easing: Easing.bezier(0.16, 1, 0.3, 1) }),
      }}
    >
      {avatarUrl ? (
        <Img src={avatarUrl} style={{ width: 40, height: 40, borderRadius: '50%', objectFit: 'cover' }} />
      ) : (
        <span style={{ display: 'grid', placeItems: 'center', width: 40, height: 40, borderRadius: '50%', background: alpha(color, 0.25), fontSize: 18 }}>{name.slice(0, 1)}</span>
      )}
      {name}
    </Interactive.Div>
  );
};

/* ---------- 場景 ---------- */

/** 有人得分時蓋在投屏上的終結特效。背景透明，底下的投屏畫面會透出來 */
export const FinishScene = ({ finish, name, avatarUrl, points }: FinishSceneProps) => {
  return (
    <FadeOut>
      <Scrim finish={finish} />
      <Shake finish={finish}>
        {finish === 'xtreme' && <GoldLeak />}
        {finish === 'xtreme' && <Slashes />}
        {finish === 'over' && <Streaks finish={finish} />}
        {finish === 'spin' && <Ripples finish={finish} />}
        {finish === 'burst' && <Explosion finish={finish} at={8} flash={4} />}
        {finish === 'xtreme' && <Explosion finish={finish} at={9} flash={7} />}
        <Top finish={finish} />
        <Headline finish={finish} points={points} />
        <Who finish={finish} name={name} avatarUrl={avatarUrl} />
      </Shake>
    </FadeOut>
  );
};
