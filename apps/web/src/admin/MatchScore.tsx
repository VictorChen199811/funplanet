import { FINISH_LABELS, FINISH_POINTS, FINISH_TYPES, matchLabel, type EventBoard, type FinishType, type MatchDetail, type MatchPlayer } from '@funplanet/shared';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { FormDialog } from '../components/FormDialog';
import { ErrorNote, Loading } from '../components/marks';
import { api, del, post } from '../lib/api';
import { formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { useStaff } from './staff';
import styles from './Referee.module.css';

function SidePanel({
  player,
  score,
  winning,
  canScore,
  pending,
  onScore,
}: {
  player: MatchPlayer;
  score: number;
  winning: boolean;
  canScore: boolean;
  pending: boolean;
  onScore: (finish: FinishType) => void;
}) {
  return (
    <div className={`${winning ? styles.sideLead : styles.side}${canScore ? ` ${styles.scoring}` : ''}`}>
      <div className={styles.sideHead}>
        <span className={styles.sideName}>{player.name}</span>
        <span className={styles.sideTeam} aria-hidden={!player.teamName}>
          {player.teamName || '\u00a0'}
        </span>
      </div>
      <span className={`${styles.sideScore} num`}>{score}</span>
      {canScore && (
        <div className={styles.finishes}>
          {FINISH_TYPES.map((f) => (
            <button key={f} type="button" className={styles.finish} disabled={pending} onClick={() => onScore(f)}>
              {FINISH_LABELS[f]}
              <span className="num">+{FINISH_POINTS[f]}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function MatchScore() {
  const { id } = useParams();
  const { me } = useStaff();
  const res = useResource<MatchDetail>(`/staff/matches/${id}`, { pollMs: 3000 });
  const board = useResource<EventBoard>(res.data ? `/staff/events/${res.data.eventId}/board` : null);
  const [swapped, setSwapped] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [offerFinish, setOfferFinish] = useState(false);
  const navigate = useNavigate();
  const act = useAction(async (fn: () => Promise<MatchDetail>) => {
    const next = await fn();
    res.setData(next);
    return next;
  });
  const finish = useAction((eventId: number) => post(`/staff/events/${eventId}/finish`));

  /** 確認勝負；若這是最後一場（全部完賽），詢問是否直接結束賽事 */
  const complete = async (matchId: number) => {
    const next = await act.run(() => post<MatchDetail>(`/staff/matches/${matchId}/complete`));
    if (!next) return;
    try {
      const b = await api<EventBoard & { canFinish: boolean }>(`/staff/events/${next.eventId}/board`);
      if (b.canFinish) setOfferFinish(true);
    } catch {
      // 查不到就不詢問，管理頁仍可手動結束
    }
  };

  if (!res.data) return <div className="page">{res.error ? <ErrorNote message={res.error} onRetry={res.reload} /> : <Loading />}</div>;
  const m = res.data;
  const pointsToWin = board.data?.pointsToWin;
  const base = `/staff/matches/${m.id}`;
  const mine = m.lockedByStaffId === me.id;
  const done = m.status === 'done';
  const p1 = m.player1;
  const p2 = m.player2;
  const started = m.lockedByStaffId !== null || m.score1 + m.score2 > 0;
  const canCancel = done ? m.canCorrect : started && (mine || me.role === 'admin' || !m.lockedByName);

  if (!p1 || !p2) {
    return (
      <div className="page">
        <h1 className="page-title">{m.eventName}</h1>
        <p>{m.isBye ? '這場是輪空，不需要判分。' : '對手尚未確定。'}</p>
        <Link to="/admin/referee">回到判分列表</Link>
      </div>
    );
  }

  const leader = m.score1 === m.score2 ? null : m.score1 > m.score2 ? p1 : p2;
  const reached = pointsToWin !== undefined && leader !== null && Math.max(m.score1, m.score2) >= pointsToWin;
  const nameOf = (entryId: number) => (entryId === p1.entryId ? p1.name : p2.name);
  const sides = [
    { player: p1, score: m.score1 },
    { player: p2, score: m.score2 },
  ];
  if (swapped) sides.reverse();

  return (
    <div className="page-wide">
      <p className="muted">
        <Link to="/admin/referee">判分列表</Link>　<Link to={`/admin/events/${m.eventId}`}>{m.eventName}</Link>
      </p>
      <h1 className="page-title">
        {matchLabel(m)}
        {pointsToWin !== undefined && <span className={styles.target}>先得 {pointsToWin} 分</span>}
      </h1>

      <p className={styles.lockLine} role="status">
        {done
          ? `已完賽，${m.winnerEntryId ? nameOf(m.winnerEntryId) : ''} 獲勝`
          : mine
            ? '你正在判分這場'
            : m.lockedByName
              ? `${m.lockedByName} 正在判分`
              : '還沒有裁判接手'}
      </p>

      <div className={styles.court}>
        {sides.map((s) => (
          <SidePanel
            key={s.player.entryId}
            player={s.player}
            score={s.score}
            winning={done ? m.winnerEntryId === s.player.entryId : leader?.entryId === s.player.entryId}
            canScore={mine && !done}
            pending={act.pending}
            onScore={(finish) => act.run(() => post<MatchDetail>(`${base}/scores`, { entryId: s.player.entryId, finish }))}
          />
        ))}
      </div>

      <div className={styles.controls}>
        {!done && !mine && (
          <button type="button" className="btn" disabled={act.pending} onClick={() => act.run(() => post<MatchDetail>(`${base}/take`))}>
            {m.lockedByName ? '接手判分' : '開始判分'}
          </button>
        )}
        {mine && !done && reached && leader && (
          <button type="button" className="btn" disabled={act.pending} onClick={() => void complete(m.id)}>
            確認 {leader.name} 獲勝
          </button>
        )}
        <button type="button" className="btn-link" onClick={() => setSwapped(!swapped)}>
          左右對調
        </button>
        {mine && !done && !confirmCancel && (
          <button type="button" className="btn-link" disabled={act.pending} onClick={() => act.run(() => post<MatchDetail>(`${base}/release`, { clearScores: false }))}>
            暫時離開，保留比分
          </button>
        )}
        {!done && !mine && me.role === 'admin' && m.lockedByName && !confirmCancel && (
          <button type="button" className="btn-link" disabled={act.pending} onClick={() => act.run(() => post<MatchDetail>(`${base}/release`, { clearScores: false }))}>
            解除 {m.lockedByName} 的判分
          </button>
        )}
        {done && m.canCorrect && !confirmCancel && (
          <button type="button" className="btn btn-outline" disabled={act.pending} onClick={() => act.run(() => post<MatchDetail>(`${base}/reopen`))}>
            修正比分
          </button>
        )}
        {canCancel &&
          (confirmCancel ? (
            <>
              <span className="field-hint">
                {done ? '會撤回勝負並清除全部得分，這場回到等待裁判。' : '會清除全部得分並解除判分，這場回到等待裁判。'}
              </span>
              <button
                type="button"
                className="btn btn-outline btn-small"
                disabled={act.pending}
                onClick={() => act.run(() => post<MatchDetail>(`${base}/cancel`)).then(() => setConfirmCancel(false))}
              >
                確定取消判分
              </button>
              <button type="button" className="btn-link" onClick={() => setConfirmCancel(false)}>
                {done ? '保留結果' : '繼續判分'}
              </button>
            </>
          ) : (
            <button type="button" className="btn-link" disabled={act.pending} onClick={() => setConfirmCancel(true)}>
              取消判分
            </button>
          ))}
      </div>
      {done && !m.canCorrect && <p className="field-hint">後續場次已開打或這一輪已全部完賽，需要修正或取消判分請找管理員。</p>}
      {act.error && <ErrorNote message={act.error} />}

      <FormDialog open={offerFinish} title="所有場次都已完賽" onClose={() => !finish.pending && setOfferFinish(false)}>
        <p>這是 {m.eventName} 的最後一場。要現在結算名次並結束賽事嗎？</p>
        <p className="field-hint">結束後會發放積分、稱號與任務獎勵，賽事資料就不能再修改。</p>
        {finish.error && <ErrorNote message={finish.error} />}
        <div className="cluster" style={{ marginTop: 'var(--space-4)' }}>
          <button
            type="button"
            className="btn"
            data-autofocus
            disabled={finish.pending}
            onClick={async () => {
              const ok = await finish.run(m.eventId);
              if (ok) navigate(`/admin/events/${m.eventId}`);
            }}
          >
            {finish.pending ? '結算中…' : '結算名次並結束賽事'}
          </button>
          <button type="button" className="btn-link" disabled={finish.pending} onClick={() => setOfferFinish(false)}>
            先不要，稍後再結束
          </button>
        </div>
      </FormDialog>

      <section className="section">
        <h2 className="section-title">判分紀錄</h2>
        {m.scores.length === 0 ? (
          <p className="muted">還沒有得分。</p>
        ) : (
          <ol className={styles.log} reversed>
            {[...m.scores].reverse().map((s) => (
              <li key={s.id}>
                <span className="num muted">{formatTime(s.createdAt)}</span>
                <span>
                  <strong>{nameOf(s.entryId)}</strong> {FINISH_LABELS[s.finish]} <span className="num">+{s.points}</span>
                </span>
                <span className="muted">{s.refereeName}</span>
                {mine && !done && (
                  <button type="button" className="btn-link" disabled={act.pending} onClick={() => act.run(() => del<MatchDetail>(`${base}/scores/${s.id}`))}>
                    撤銷
                  </button>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
