import { FINISH_LABELS, FINISH_POINTS, FINISH_TYPES, matchLabel, WIN_ONLY_GAMES, type EventBoard, type FinishType, type MatchDetail, type MatchPlayer } from '@funplanet/shared';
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
  winOnly,
  picked,
  onPick,
  memberPoints,
  scorer,
  onScorer,
}: {
  player: MatchPlayer;
  score: number;
  winning: boolean;
  canScore: boolean;
  pending: boolean;
  onScore: (finish: FinishType) => void;
  /** 只記勝負：不顯示比分，改成點選勝方 */
  winOnly: boolean;
  picked: boolean;
  onPick: () => void;
  /** 團體賽：各隊員在這場拿到的分數 */
  memberPoints: Map<number, number>;
  /** 團體賽：這一局得分的隊員 */
  scorer: number | null;
  onScorer: (entryId: number | null) => void;
}) {
  const members = player.members ?? null;
  const needsScorer = members !== null && scorer === null;
  return (
    <div className={`${winning ? styles.sideLead : styles.side}${canScore || members ? ` ${styles.scoring}` : ''}`}>
      <div className={styles.sideHead}>
        <span className={styles.sideName}>{player.name}</span>
        <span className={styles.sideTeam} aria-hidden={!player.teamName}>
          {player.teamName || '\u00a0'}
        </span>
      </div>
      {winOnly ? (
        <span className={styles.sideVerdict}>{winning ? '勝' : '\u00a0'}</span>
      ) : (
        <span className={`${styles.sideScore} num`}>{score}</span>
      )}
      {canScore && winOnly && (
        <button type="button" className={styles.pick} aria-pressed={picked} disabled={pending} onClick={onPick}>
          {picked ? '已選為勝方' : '判定勝方'}
        </button>
      )}
      {members && (
        <div className={styles.teamControls}>
          <div className={styles.members} role="group" aria-label={`${player.name} 得分隊員`}>
            {members.map((member) => (
              <button
                key={member.entryId}
                type="button"
                className={styles.member}
                aria-pressed={scorer === member.entryId}
                disabled={!canScore || pending}
                onClick={() => onScorer(scorer === member.entryId ? null : member.entryId)}
              >
                {member.name}
                <span className="num">{memberPoints.get(member.entryId) ?? 0} 分</span>
              </button>
            ))}
          </div>
          {canScore && !winOnly && <p className="field-hint">{needsScorer ? '先選這一局得分的隊員，再選得分方式。' : '選擇得分方式。'}</p>}
          {canScore && !winOnly && <Finishes pending={pending} disabled={needsScorer} onScore={onScore} />}
        </div>
      )}
      {canScore && !winOnly && !members && <Finishes pending={pending} disabled={false} onScore={onScore} />}
    </div>
  );
}

function Finishes({ pending, disabled, onScore }: { pending: boolean; disabled: boolean; onScore: (finish: FinishType) => void }) {
  return (
    <div className={styles.finishes}>
      {FINISH_TYPES.map((f) => (
        <button key={f} type="button" className={styles.finish} disabled={pending || disabled} onClick={() => onScore(f)}>
          {FINISH_LABELS[f]}
          <span className="num">+{FINISH_POINTS[f]}</span>
        </button>
      ))}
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
  const [picked, setPicked] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [scorers, setScorers] = useState<Record<number, number | null>>({});
  const navigate = useNavigate();
  const act = useAction(async (fn: () => Promise<MatchDetail>) => {
    const next = await fn();
    res.setData(next);
    setPicked(null);
    setScorers({});
    return next;
  });
  const finish = useAction((eventId: number) => post(`/staff/events/${eventId}/finish`));

  /** 確認勝負；若這是最後一場（全部完賽），詢問是否直接結束賽事 */
  const complete = async (send: () => Promise<MatchDetail>) => {
    const next = await act.run(send);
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
  const winOnly = WIN_ONLY_GAMES.includes(m.game);
  const started = m.lockedByStaffId !== null || m.score1 + m.score2 > 0;
  /** 單筆刪除判分紀錄：判分中由接手的裁判或管理員；已完賽沿用修正比分的權限；賽事結束後只有管理員 */
  const canDeleteScore = m.canDeleteAfterFinish || (done ? m.canCorrect : mine || me.role === 'admin');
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
  const memberNames = new Map([...(p1.members ?? []), ...(p2.members ?? [])].map((x) => [x.entryId, x.name] as const));
  const memberPoints = new Map<number, number>();
  for (const s of m.scores) if (s.memberEntryId !== null) memberPoints.set(s.memberEntryId, (memberPoints.get(s.memberEntryId) ?? 0) + s.points);
  const pickedPlayer = picked === p1.entryId ? p1 : picked === p2.entryId ? p2 : null;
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
        {winOnly ? <span className={styles.target}>只記勝負</span> : pointsToWin !== undefined && <span className={styles.target}>先得 {pointsToWin} 分</span>}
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
            winning={done ? m.winnerEntryId === s.player.entryId : winOnly ? picked === s.player.entryId : leader?.entryId === s.player.entryId}
            canScore={mine && !done}
            pending={act.pending}
            onScore={(finish) =>
              act.run(() => post<MatchDetail>(`${base}/scores`, { entryId: s.player.entryId, finish, memberEntryId: scorers[s.player.entryId] ?? null }))
            }
            memberPoints={memberPoints}
            scorer={scorers[s.player.entryId] ?? null}
            onScorer={(entryId) => setScorers({ [s.player.entryId]: entryId })}
            winOnly={winOnly}
            picked={picked === s.player.entryId}
            onPick={() => setPicked(picked === s.player.entryId ? null : s.player.entryId)}
          />
        ))}
      </div>

      <div className={styles.controls}>
        {!done && !mine && (
          <button type="button" className="btn" disabled={act.pending} onClick={() => act.run(() => post<MatchDetail>(`${base}/take`))}>
            {m.lockedByName ? '接手判分' : '開始判分'}
          </button>
        )}
        {!winOnly && mine && !done && reached && leader && (
          <button type="button" className="btn" disabled={act.pending} onClick={() => void complete(() => post<MatchDetail>(`${base}/complete`))}>
            確認 {leader.name} 獲勝
          </button>
        )}
        {winOnly && mine && !done && pickedPlayer && (
          <button
            type="button"
            className="btn"
            disabled={act.pending}
            onClick={() => void complete(() => post<MatchDetail>(`${base}/winner`, { entryId: pickedPlayer.entryId }))}
          >
            確認 {pickedPlayer.name} 獲勝
          </button>
        )}
        <button type="button" className="btn btn-outline btn-small" onClick={() => setSwapped(!swapped)}>
          左右對調
        </button>
        {mine && !done && !confirmCancel && (
          <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => act.run(() => post<MatchDetail>(`${base}/release`, { clearScores: false }))}>
            {winOnly ? '暫時離開' : '暫時離開，保留比分'}
          </button>
        )}
        {!done && !mine && me.role === 'admin' && m.lockedByName && !confirmCancel && (
          <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => act.run(() => post<MatchDetail>(`${base}/release`, { clearScores: false }))}>
            解除 {m.lockedByName} 的判分
          </button>
        )}
        {done && m.canCorrect && !confirmCancel && (
          <button type="button" className="btn btn-outline" disabled={act.pending} onClick={() => act.run(() => post<MatchDetail>(`${base}/reopen`))}>
            {winOnly ? '修正勝負' : '修正比分'}
          </button>
        )}
        {canCancel &&
          (confirmCancel ? (
            <>
              <span className="field-hint">
                {winOnly
                  ? done
                    ? '會撤回勝負，這場回到等待裁判。'
                    : '會解除判分，這場回到等待裁判。'
                  : done
                    ? '會撤回勝負並清除全部得分，這場回到等待裁判。'
                    : '會清除全部得分並解除判分，這場回到等待裁判。'}
              </span>
              <button
                type="button"
                className="btn btn-outline btn-small"
                disabled={act.pending}
                onClick={() => act.run(() => post<MatchDetail>(`${base}/cancel`)).then(() => setConfirmCancel(false))}
              >
                確定取消判分
              </button>
              <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirmCancel(false)}>
                {done ? '保留結果' : '繼續判分'}
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => setConfirmCancel(true)}>
              取消判分
            </button>
          ))}
      </div>
      {done && !m.canCorrect && !m.canDeleteAfterFinish && <p className="field-hint">後續場次已開打或這一輪已全部完賽，需要修正或取消判分請找管理員。</p>}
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
          <button type="button" className="btn btn-outline btn-small" disabled={finish.pending} onClick={() => setOfferFinish(false)}>
            先不要，稍後再結束
          </button>
        </div>
      </FormDialog>

      {!winOnly && <section className="section">
        <h2 className="section-title">判分紀錄</h2>
        {m.canDeleteAfterFinish && m.scores.length > 0 ? (
          <p className="field-hint">賽事已結束：刪除只會拿掉這筆紀錄並扣回比分，勝負、名次與積分都不變。刪掉後勝負會改變的紀錄不能刪。</p>
        ) : (
          canDeleteScore && done && m.scores.length > 0 && <p className="field-hint">這場已完賽，刪除任一筆紀錄後會退回判分中，由你接手重新確認勝負。</p>
        )}
        {m.scores.length === 0 ? (
          <p className="muted">還沒有得分。</p>
        ) : (
          <ol className={styles.log} reversed>
            {[...m.scores].reverse().map((s) => (
              <li key={s.id}>
                <span className="num muted">{formatTime(s.createdAt)}</span>
                <span>
                  <strong>{nameOf(s.entryId)}</strong>
                  {s.memberEntryId !== null && <> {memberNames.get(s.memberEntryId)}</>} {FINISH_LABELS[s.finish]} <span className="num">+{s.points}</span>
                </span>
                <span className="muted">{s.refereeName}</span>
                {canDeleteScore &&
                  (confirmDelete === s.id ? (
                    <span className={styles.logConfirm}>
                      <button
                        type="button"
                        className="btn btn-outline btn-small"
                        disabled={act.pending}
                        onClick={() => act.run(() => del<MatchDetail>(`${base}/scores/${s.id}`)).then(() => setConfirmDelete(null))}
                      >
                        確定刪除
                      </button>
                      <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirmDelete(null)}>
                        保留
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => setConfirmDelete(s.id)}>
                      刪除
                    </button>
                  ))}
              </li>
            ))}
          </ol>
        )}
      </section>}
    </div>
  );
}
