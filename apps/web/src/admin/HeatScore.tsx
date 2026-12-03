import { heatLabel, type EventBoard, type HeatDetail } from '@funplanet/shared';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { FormDialog } from '../components/FormDialog';
import { MatchIdentity } from '../components/MatchIdentity';
import { ErrorNote, Loading } from '../components/marks';
import { api, post } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';
import { useStaff } from './staff';
import styles from './Referee.module.css';

/** 四驅車一組的名次：依抵達順序逐一點選選手，前幾名自動標記晉級 */
export function HeatScore() {
  const { id } = useParams();
  const { me } = useStaff();
  const res = useResource<HeatDetail>(`/staff/heats/${id}`, { pollMs: 3000 });
  const [order, setOrder] = useState<number[]>([]);
  const [offerFinish, setOfferFinish] = useState(false);
  const navigate = useNavigate();
  const act = useAction(async (fn: () => Promise<HeatDetail>) => {
    const next = await fn();
    res.setData(next);
    setOrder([]);
    return next;
  });
  const finish = useAction((eventId: number) => post(`/staff/events/${eventId}/finish`));

  if (!res.data) return <div className="page">{res.error ? <ErrorNote message={res.error} onRetry={res.reload} /> : <Loading />}</div>;
  const h = res.data;
  const base = `/staff/heats/${h.id}`;
  const mine = h.lockedByStaffId === me.id;
  const done = h.status === 'done';
  const players = h.lanes.flatMap((l) => (l.player ? [l.player] : []));
  const ready = players.length === h.lanes.length;
  const recording = mine && !done;
  const complete = order.length === players.length;

  const submit = async () => {
    const next = await act.run(() => post<HeatDetail>(`${base}/result`, { order }));
    if (!next) return;
    try {
      const b = await api<EventBoard & { canFinish: boolean }>(`/staff/events/${next.eventId}/board`);
      if (b.canFinish) setOfferFinish(true);
    } catch {
      // 查不到就不詢問，管理頁仍可手動結束
    }
  };

  const toggle = (entryId: number) => setOrder(order.includes(entryId) ? order.filter((x) => x !== entryId) : [...order, entryId]);
  const shown = done ? [...h.lanes].sort((a, b) => (a.place ?? 99) - (b.place ?? 99)) : h.lanes;

  return (
    <div className="page-wide">
      <p className="muted">
        <Link to="/admin/referee">判分列表</Link>　<Link to={`/admin/events/${h.eventId}`}>{h.eventName}</Link>
      </p>
      <h1 className="page-title">
        {heatLabel(h)}
        <span className={styles.target}>{h.final ? '排出全部名次' : `前 ${h.advance} 名晉級`}</span>
      </h1>

      <p className={styles.lockLine} role="status">
        {done ? '已完賽' : mine ? '依抵達順序點選選手' : h.lockedByName ? `${h.lockedByName} 正在記錄` : ready ? '還沒有裁判接手' : '這一組的選手尚未確定'}
      </p>

      <ol className={styles.heatLanes}>
        {shown.map((lane) => {
          const entryId = lane.player?.entryId;
          const picked = entryId !== undefined ? order.indexOf(entryId) + 1 : 0;
          const place = done ? lane.place : picked || null;
          const advancing = place !== null && !h.final && place <= h.advance;
          const content = (
            <>
              <span className={`${styles.heatPlace} num`} aria-label={place ? `第 ${place} 名` : '尚未排名'}>
                {place ?? '–'}
              </span>
              <span className={styles.heatPlayer}>{lane.player ? <MatchIdentity player={lane.player} /> : lane.source ?? '待定'}</span>
              {advancing && <span className={styles.heatAdvance}>晉級</span>}
            </>
          );
          return (
            <li key={lane.lane}>
              {recording && entryId !== undefined ? (
                <button type="button" className={styles.heatLane} aria-pressed={picked > 0} disabled={act.pending} onClick={() => toggle(entryId)}>
                  {content}
                </button>
              ) : (
                <div className={styles.heatLane}>{content}</div>
              )}
            </li>
          );
        })}
      </ol>

      <div className={styles.controls}>
        {!done && !mine && ready && (
          <button type="button" className="btn" disabled={act.pending} onClick={() => act.run(() => post<HeatDetail>(`${base}/take`))}>
            {h.lockedByName ? '接手記錄' : '開始記錄'}
          </button>
        )}
        {recording && (
          <button type="button" className="btn" disabled={act.pending || !complete} onClick={() => void submit()}>
            送出名次
          </button>
        )}
        {recording && order.length > 0 && (
          <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => setOrder([])}>
            全部重排
          </button>
        )}
        {recording && (
          <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => act.run(() => post<HeatDetail>(`${base}/release`))}>
            暫時離開
          </button>
        )}
        {!done && !mine && me.role === 'admin' && h.lockedByName && (
          <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => act.run(() => post<HeatDetail>(`${base}/release`))}>
            解除 {h.lockedByName} 的記錄
          </button>
        )}
        {done && h.canCorrect && (
          <button type="button" className="btn btn-outline" disabled={act.pending} onClick={() => act.run(() => post<HeatDetail>(`${base}/reopen`))}>
            修正名次
          </button>
        )}
      </div>
      {recording && !complete && <p className="field-hint">還有 {players.length - order.length} 位選手沒有排名。點已排名的選手可以取消。</p>}
      {done && !h.canCorrect && <p className="field-hint">後續組已開跑，需要修正名次請找管理員。</p>}
      {act.error && <ErrorNote message={act.error} />}

      <FormDialog open={offerFinish} title="所有組都已完賽" onClose={() => !finish.pending && setOfferFinish(false)}>
        <p>這是 {h.eventName} 的最後一組。要現在結算名次並結束賽事嗎？</p>
        <p className="field-hint">結束後會發放積分、稱號與任務獎勵，賽事資料就不能再修改。</p>
        {finish.error && <ErrorNote message={finish.error} />}
        <div className="cluster" style={{ marginTop: 'var(--space-4)' }}>
          <button
            type="button"
            className="btn"
            data-autofocus
            disabled={finish.pending}
            onClick={async () => {
              const ok = await finish.run(h.eventId);
              if (ok) navigate(`/admin/events/${h.eventId}`);
            }}
          >
            {finish.pending ? '結算中…' : '結算名次並結束賽事'}
          </button>
          <button type="button" className="btn btn-outline btn-small" disabled={finish.pending} onClick={() => setOfferFinish(false)}>
            先不要，稍後再結束
          </button>
        </div>
      </FormDialog>
    </div>
  );
}
