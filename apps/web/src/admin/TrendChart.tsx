import type { DashboardTrend, DashboardTrendPoint } from '@funplanet/shared';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { dateKey } from '../lib/format';
import styles from './TrendChart.module.css';

const METRICS = [
  { key: 'income', label: '收入', unit: '元' },
  { key: 'checkedIn', label: '報到人次', unit: '人次' },
  { key: 'joined', label: '新增會員', unit: '人' },
  { key: 'pointsIssued', label: '點數發出', unit: '點' },
] as const satisfies readonly { key: keyof DashboardTrendPoint; label: string; unit: string }[];

const HEIGHT = 220;
const TOP = 20;
const BOTTOM = 28;
const RIGHT = 16;
const TICKS = 4;

const num = (n: number) => n.toLocaleString('zh-TW');

/** YYYY-MM-DD → M/D */
function monthDay(date: string) {
  const [, m, d] = date.split('-');
  return `${Number(m)}/${Number(d)}`;
}

const pointLabel = (trend: DashboardTrend, p: DashboardTrendPoint) =>
  trend.unit === 'week' && p.endDate !== p.date ? `${monthDay(p.date)}–${monthDay(p.endDate)}` : monthDay(p.date);

/** 取整齊的刻度間距，最小 1，所有指標都是整數 */
function niceStep(max: number) {
  const raw = Math.max(1, max / TICKS);
  const base = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((k) => k * base).find((s) => s >= raw)!;
}

export function TrendChart({ trend }: { trend: DashboardTrend }) {
  const [metricKey, setMetricKey] = useState<(typeof METRICS)[number]['key']>('income');
  const [active, setActive] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 換期間後點的意義不同，收起提示
  useEffect(() => setActive(null), [trend]);

  const metric = METRICS.find((m) => m.key === metricKey)!;
  const points = trend.points;
  const values = points.map((p) => p[metric.key]);
  // 還沒到的日子不畫成 0，線停在今天；但若那天已經有資料就照畫
  const today = dateKey();
  const last = points.reduce((acc, p, i) => (p.date <= today || values[i]! > 0 ? i : acc), -1);
  const drawn = values.slice(0, last + 1);
  const total = drawn.reduce((a, b) => a + b, 0);
  const max = Math.max(0, ...drawn);

  const step = niceStep(max);
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const left = Math.max(...ticks.map((t) => num(t).length)) * 8 + 10;
  const plotWidth = Math.max(0, width - left - RIGHT);
  const x = (i: number) => left + (points.length < 2 ? plotWidth / 2 : (i / (points.length - 1)) * plotWidth);
  const y = (v: number) => TOP + (1 - v / top) * (HEIGHT - TOP - BOTTOM);

  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(plotWidth / 52))));
  const path = drawn.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i)},${y(v)}`).join('');
  const shown = active !== null && active <= last ? active : null;
  const marker = shown ?? last;

  const track = (e: PointerEvent<SVGSVGElement>) => {
    if (last < 0) return;
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left - left;
    const i = points.length < 2 || plotWidth === 0 ? 0 : Math.round((px / plotWidth) * (points.length - 1));
    setActive(Math.min(last, Math.max(0, i)));
  };
  const onKey = (e: KeyboardEvent) => {
    if (last < 0) return;
    const from = shown ?? last;
    const next = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setActive(Math.min(last, Math.max(0, next)));
  };

  return (
    <>
      <div className={`tabs ${styles.metrics}`} role="tablist" aria-label="趨勢指標">
        {METRICS.map((m) => (
          <button key={m.key} type="button" role="tab" className="tab" aria-selected={m.key === metricKey} onClick={() => setMetricKey(m.key)}>
            {m.label}
          </button>
        ))}
      </div>
      <p className={styles.caption}>
        {trend.unit === 'week' ? '每週' : '每日'}
        {metric.label}（{metric.unit}），合計 {num(total)}
      </p>

      <div ref={box} className={styles.chart}>
        {width > 0 && last >= 0 && (
          <svg
            width={width}
            height={HEIGHT}
            tabIndex={0}
            role="img"
            aria-label={`${metric.label}趨勢折線圖，合計 ${num(total)} ${metric.unit}，最高 ${num(max)} ${metric.unit}。可用左右鍵查看每個點。`}
            onPointerMove={track}
            onPointerDown={track}
            onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
            onFocus={(e) => e.currentTarget.matches(':focus-visible') && setActive((a) => a ?? last)}
            onBlur={() => setActive(null)}
            onKeyDown={onKey}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={left} x2={width - RIGHT} y1={y(t)} y2={y(t)} className={t === 0 ? styles.axis : styles.grid} />
                <text x={left - 8} y={y(t)} dy="0.35em" textAnchor="end" className={styles.tick}>
                  {num(t)}
                </text>
              </g>
            ))}
            {points.map((p, i) =>
              i % every === 0 ? (
                <text key={p.date} x={x(i)} y={HEIGHT - 8} textAnchor="middle" className={styles.tick}>
                  {monthDay(p.date)}
                </text>
              ) : null,
            )}
            {shown !== null && <line x1={x(shown)} x2={x(shown)} y1={TOP} y2={y(0)} className={styles.crosshair} />}
            <path d={path} className={styles.line} />
            <circle cx={x(marker)} cy={y(drawn[marker]!)} r={5} className={styles.dot} />
          </svg>
        )}
        {last < 0 && <p className="muted">這段期間還沒開始。</p>}
        {shown !== null && (
          <div
            className={styles.tooltip}
            aria-live="polite"
            style={x(shown) > width / 2 ? { right: width - x(shown) + 10 } : { left: x(shown) + 10 }}
          >
            <strong>
              {num(drawn[shown]!)} {metric.unit}
            </strong>
            <span>{pointLabel(trend, points[shown]!)}</span>
          </div>
        )}
      </div>

      <details className={styles.details}>
        <summary>查看數據表</summary>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">日期</th>
                {METRICS.map((m) => (
                  <th key={m.key} scope="col">
                    {m.label}（{m.unit}）
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.date}>
                  <td className="num">{pointLabel(trend, p)}</td>
                  {METRICS.map((m) => (
                    <td key={m.key} className="num">
                      {num(p[m.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
