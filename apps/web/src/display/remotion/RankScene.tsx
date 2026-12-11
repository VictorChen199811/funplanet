import type { DisplayRankChange } from '@funplanet/shared';
import { AbsoluteFill, Easing, Img, Interactive, interpolate, useCurrentFrame } from 'remotion';
import { alpha, CHAMFER, COSMOS, FONT, WIDE } from './theme';

/** 10.5 秒：賽前名次進場 → 停 → 一起滑到新名次 → 亮出升降 → 停留 */
export const RANK_FRAMES = 315;

// Remotion 的 props 必須能當成 Record<string, unknown>，所以用 type 而不是 interface
export type RankSceneProps = {
  changes: DisplayRankChange[];
  title: string;
};

const TOP = 10;
const ROW = 52;
/** 開始滑動、滑動長度、亮出升降的時間點（格） */
const MOVE = 75;
const MOVE_LEN = 54;
const REVEAL = MOVE + 57;

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const MOVE_EASE = Easing.bezier(0.65, 0, 0.35, 1);

type Slots = { before: Map<number, number>; after: Map<number, number> };

/**
 * 每個人在賽前、賽後各排第幾格（從 0 起）。同分並列時名次相同，但各佔一格，不會疊在一起。
 * 不在前 10 名的不在表內：進榜的從榜外滑上來、掉出的往下滑出。
 */
export function slotsOf(changes: DisplayRankChange[]): Slots {
  const order = (key: 'before' | 'after', points: 'beforePoints' | 'afterPoints') =>
    new Map(
      changes
        .filter((c) => c[key] !== null)
        .sort((a, b) => a[key]! - b[key]! || b[points] - a[points] || a.userId - b.userId)
        .map((c, i) => [c.userId, i] as const),
    );
  return { before: order('before', 'beforePoints'), after: order('after', 'afterPoints') };
}

const MEDAL: Record<number, string> = { 1: COSMOS.goldDeep, 2: COSMOS.silverDeep, 3: COSMOS.bronzeDeep };

function Delta({ change }: { change: DisplayRankChange }) {
  const chip = { padding: '0 8px', border: `1px solid ${COSMOS.stellar}`, background: alpha(COSMOS.stellar, 0.16), color: COSMOS.goldDeep, clipPath: CHAMFER };
  if (change.after === null) return <span style={{ color: alpha(COSMOS.starlight, 0.5) }}>跌出前 {TOP}</span>;
  if (change.before === null) return <span style={chip}>新進榜</span>;
  const diff = change.before - change.after;
  if (diff > 0) return <span style={{ color: COSMOS.ion }}>▲ {diff}</span>;
  if (diff < 0) return <span style={{ color: alpha(COSMOS.starlight, 0.5) }}>▼ {-diff}</span>;
  return <span style={{ color: alpha(COSMOS.starlight, 0.5) }}>—</span>;
}

function Row({ change, slots, rows }: { change: DisplayRankChange; slots: Slots; rows: number }) {
  const frame = useCurrentFrame();
  const before = slots.before.get(change.userId);
  const after = slots.after.get(change.userId);
  const outside = rows * ROW;
  const fromY = before === undefined ? outside : before * ROW;
  const toY = after === undefined ? outside : after * ROW;
  const rising = after !== undefined && (before === undefined || after < before);
  // 進場順序照賽前名次；賽前不在榜上的人等到滑動時才出現
  const enterAt = 6 + (before ?? 0) * 2;
  const revealAt = REVEAL + (after ?? rows) * 2.4;
  const moved = frame >= MOVE + MOVE_LEN / 2;
  const rank = moved ? change.after : change.before;
  const moving = frame >= MOVE && frame < MOVE + MOVE_LEN;

  const intro = before === undefined ? 0 : interpolate(frame, [enterAt, enterAt + 18], [0, 1], { ...clamp, easing: Easing.bezier(0.16, 1, 0.3, 1) });
  const move = interpolate(frame, [MOVE, MOVE + MOVE_LEN], [0, 1], { ...clamp, easing: MOVE_EASE });
  const visibleBefore = before === undefined ? 0 : 1;
  const visibleAfter = after === undefined ? 0 : 1;

  return (
    <li
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        zIndex: rising && moving ? 2 : 1,
        display: 'grid',
        gridTemplateColumns: '48px auto minmax(0, 1fr) 112px 96px',
        alignItems: 'center',
        gap: 12,
        height: ROW - 4,
        padding: '0 16px',
        border: `1px solid ${rising && moving ? COSMOS.ion : alpha(COSMOS.ion, 0.18)}`,
        background: COSMOS.plate,
        clipPath: CHAMFER,
        // 滑動前看賽前是否在榜上；滑動時淡入（進榜）或淡出（跌出）
        opacity: frame < MOVE ? intro * visibleBefore : interpolate(move, [0, 1], [visibleBefore, visibleAfter]),
        // 賽前不在榜上的人沒有進場滑入，直接從榜外往上滑
        translate: `${before === undefined ? 0 : interpolate(intro, [0, 1], [-48, 0])}px ${fromY + (toY - fromY) * move}px`,
        scale: rising ? interpolate(frame, [MOVE, MOVE + 15, MOVE + 30], [1, 1.03, 1], clamp) : 1,
      }}
    >
      <span style={{ ...WIDE, fontSize: 22, lineHeight: 1, textAlign: 'center', color: rank !== null && MEDAL[rank] ? MEDAL[rank] : COSMOS.starlight }}>{rank ?? '—'}</span>
      {change.avatarUrl ? (
        <Img src={change.avatarUrl} style={{ width: 36, height: 36, borderRadius: '50%', objectFit: 'cover' }} />
      ) : (
        <span style={{ display: 'grid', placeItems: 'center', width: 36, height: 36, borderRadius: '50%', background: alpha(COSMOS.ion, 0.16), fontSize: 15, color: COSMOS.starlight }}>
          {change.name.slice(0, 1)}
        </span>
      )}
      <span style={{ display: 'flex', alignItems: 'baseline', gap: 8, overflow: 'hidden', whiteSpace: 'nowrap', fontSize: 17, color: COSMOS.starlight }}>
        <strong>{change.name}</strong>
        {change.teamName && <span style={{ fontSize: 13, color: COSMOS.dust }}>{change.teamName}</span>}
      </span>
      <span
        style={{
          justifySelf: 'end',
          fontSize: 15,
          fontWeight: 600,
          opacity: interpolate(frame, [revealAt, revealAt + 8], [0, 1], clamp),
          scale: interpolate(frame, [revealAt, revealAt + 12], [0.6, 1], { ...clamp, easing: Easing.spring({ damping: 10 }), output: 'perceptual-scale' }),
        }}
      >
        <Delta change={change} />
      </span>
      <span style={{ textAlign: 'right', fontSize: 17, fontWeight: 600, color: COSMOS.starlight, fontVariantNumeric: 'tabular-nums' }}>
        {Math.round(interpolate(frame, [MOVE, MOVE + MOVE_LEN], [change.beforePoints, change.afterPoints], { ...clamp, easing: Easing.bezier(0.33, 1, 0.68, 1) }))} 分
      </span>
    </li>
  );
}

const Head = ({ title }: { title: string }) => {
  const frame = useCurrentFrame();
  const latest = frame >= MOVE;
  return (
    <Interactive.Div
      name="標題"
      style={{
        display: 'flex',
        alignItems: 'end',
        justifyContent: 'space-between',
        gap: 16,
        marginBottom: 12,
        opacity: interpolate(frame, [0, 18], [0, 1], clamp),
        translate: interpolate(frame, [0, 18], ['0px -16px', '0px 0px'], { ...clamp, easing: Easing.bezier(0.16, 1, 0.3, 1) }),
      }}
    >
      <div style={{ display: 'grid', gap: 2 }}>
        <span style={{ ...WIDE, fontSize: 40, lineHeight: 1, color: COSMOS.ion }}>Season Rank</span>
        <span style={{ fontSize: 17, color: COSMOS.starlight }}>{title}</span>
      </div>
      <span
        style={{
          marginBottom: 12,
          padding: '4px 16px',
          background: COSMOS.ion,
          clipPath: CHAMFER,
          fontSize: 15,
          fontWeight: 600,
          color: COSMOS.onAccent,
          scale: interpolate(frame, [MOVE, MOVE + 6, MOVE + 12], [1, 1.15, 1], clamp),
        }}
      >
        {latest ? '最新排名' : '賽前排名'}
      </span>
    </Interactive.Div>
  );
};

/** 本季排行榜前 10 名：從賽前名次滑到賽後名次 */
export const RankScene = ({ changes, title }: RankSceneProps) => {
  const slots = slotsOf(changes);
  const rows = Math.max(slots.before.size, slots.after.size);
  return (
    <AbsoluteFill style={{ alignItems: 'center', padding: '24px 48px', fontFamily: FONT }}>
      <div style={{ width: 896 }}>
        <Head title={title} />
        <ol style={{ position: 'relative', height: rows * ROW, margin: 0, padding: 0, listStyle: 'none', overflow: 'hidden' }}>
          {changes.map((c) => (
            <Row key={c.userId} change={c} slots={slots} rows={rows} />
          ))}
        </ol>
      </div>
    </AbsoluteFill>
  );
};
