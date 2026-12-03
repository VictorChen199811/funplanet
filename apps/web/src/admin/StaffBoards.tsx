import { STAFF_BOARD_LABELS, STAFF_BOARDS, type Season, type StaffBoard } from '@funplanet/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Outlet } from 'react-router';
import { FormDialog } from '../components/FormDialog';
import { ScannerCamera } from '../components/ScannerCamera';
import { ErrorNote, Loading } from '../components/marks';
import { del, errorMessage, patch, post } from '../lib/api';
import { useApp } from '../lib/app';
import { formatDate, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './admin.module.css';
import { useStaff } from './staff';

interface BoardLedger {
  board: StaffBoard;
  user: { id: number; memberNo: string; displayName: string; teamName: string | null; pointBalance: number };
  total: number;
  adjustments: { id: number; delta: number; points: number | null; reason: string; staffName: string; createdAt: string }[];
}

interface RecentRow {
  id: number;
  userId: number;
  userName: string;
  delta: number;
  points: number | null;
  reason: string;
  staffName: string;
  createdAt: string;
}

/** 選手「我的」頁面上的會員碼；掃碼槍打進搜尋框時也認得 */
const MEMBER_CODE = /^FP1\.\d+\./;
const REPEAT_MS = 4000;

function signed(n: number) {
  return n > 0 ? `+${n}` : String(n);
}

/** 排行榜：賽季設定（排名圖、名額）、夾娃娃高手積分與一番賞達人登記放在同一頁 */
export function Leaderboards() {
  const { can } = useStaff();
  const tabs = [...(can('admin') ? [{ to: 'seasons', label: '賽季' }] : []), ...STAFF_BOARDS.map((b) => ({ to: b, label: STAFF_BOARD_LABELS[b] }))];
  return (
    <div className="page-wide">
      <h1 className="page-title">排行榜</h1>
      <nav className="tabs" aria-label="排行榜">
        {tabs.map((tab) => (
          <NavLink key={tab.to} to={tab.to} className="tab" end={tab.to !== 'ichiban'}>
            {tab.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}

export function LeaderboardsIndex() {
  const { can } = useStaff();
  return <Navigate to={can('admin') ? 'seasons' : STAFF_BOARDS[0]} replace />;
}

export interface StaffPlayer {
  id: number;
  memberNo: string;
  displayName: string;
  teamName: string | null;
}

/** 排行榜頁共用的賽季選擇：預設目前賽季，沒有就用最新的 */
export function useBoardSeason() {
  const { config } = useApp();
  const seasons = useResource<Season[]>('/staff/seasons');
  const [seasonId, setSeasonId] = useState(config.currentSeasonId);
  useEffect(() => {
    if (!seasonId && seasons.data?.[0]) setSeasonId(seasons.data[0].id);
  }, [seasonId, seasons.data]);
  const field =
    (seasons.data?.length ?? 0) > 1 ? (
      <label className="field" style={{ maxWidth: '16rem' }}>
        <span className="field-label">賽季</span>
        <select className="select" value={seasonId ?? ''} onChange={(e) => setSeasonId(Number(e.target.value))}>
          {seasons.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
    ) : null;
  return { seasonId, field };
}

/** 用名稱、編號、Email 搜尋或掃會員碼找選手；paused 時（視窗開著）不理會掃碼 */
export function PlayerFinder({ onPick, paused }: { onPick: (player: StaffPlayer) => void; paused: boolean }) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [scanError, setScanError] = useState<string | null>(null);
  const lastScan = useRef<{ code: string; at: number } | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const pick = useRef(onPick);
  pick.current = onPick;

  const lookup = useCallback(async (raw: string) => {
    const code = raw.trim();
    if (!code || pausedRef.current) return;
    if (lastScan.current?.code === code && Date.now() - lastScan.current.at < REPEAT_MS) return;
    lastScan.current = { code, at: Date.now() };
    try {
      const found = await post<StaffPlayer>('/staff/players/lookup', { code });
      setScanError(null);
      pick.current(found);
      navigator.vibrate?.(60);
    } catch (err) {
      setScanError(errorMessage(err));
      navigator.vibrate?.([40, 60, 40]);
    }
  }, []);

  const players = useResource<StaffPlayer[]>(query ? `/staff/players?q=${encodeURIComponent(query)}` : null);

  return (
    <>
      <form
        className={styles.toolbar}
        onSubmit={(e) => {
          e.preventDefault();
          const text = q.trim();
          if (MEMBER_CODE.test(text)) {
            lastScan.current = null;
            setQ('');
            void lookup(text);
          } else {
            setQuery(text);
          }
        }}
      >
        <label className="field">
          <span className="field-label">找選手</span>
          <input className="input" value={q} placeholder="名稱、選手編號、Email 或會員碼" onChange={(e) => setQ(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-outline">
          搜尋
        </button>
      </form>
      <div className="stack" style={{ marginTop: 'var(--space-4)' }}>
        <p className="field-hint">也可以請選手打開「我的」頁面出示會員碼，掃到就會直接開啟登記視窗。掃碼槍可以直接輸入到上面的搜尋框。</p>
        <ScannerCamera onCode={(code) => void lookup(code)} openLabel="掃碼找會員" />
        {scanError && <ErrorNote message={scanError} />}
      </div>
      {query && players.loading && !players.data && <Loading label="正在搜尋選手" />}
      {query && players.error && <ErrorNote message={players.error} onRetry={players.reload} />}
      {query && players.data && players.data.length === 0 && <p className="muted">找不到符合的選手。</p>}
      {query && players.data && players.data.length > 0 && (
        <ul>
          {players.data.map((p) => (
            <li key={p.id}>
              <button type="button" className="btn-link" aria-haspopup="dialog" onClick={() => onPick(p)}>
                {p.displayName}
              </button>
              <span className="muted">
                {' '}
                {p.memberNo}
                {p.teamName ? `　${p.teamName}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** 紀錄列的「編輯／刪除」；刪除要再按一次確認 */
export function RecordActions({
  label,
  editing,
  pending,
  onEdit,
  onDelete,
}: {
  label: string;
  editing: boolean;
  pending: boolean;
  onEdit: () => void;
  onDelete: () => Promise<unknown>;
}) {
  const [confirming, setConfirming] = useState(false);
  if (editing) return <span className="muted">修改中</span>;
  if (confirming)
    return (
      <span className={styles.recordActions}>
        <button
          type="button"
          className="btn btn-outline btn-small"
          disabled={pending}
          onClick={async () => {
            await onDelete();
            setConfirming(false);
          }}
        >
          確定刪除
        </button>
        <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirming(false)}>
          取消
        </button>
      </span>
    );
  return (
    <span className={styles.recordActions}>
      <button type="button" className="btn btn-outline btn-small" aria-label={`編輯 ${label}`} onClick={onEdit}>
        編輯
      </button>
      <button type="button" className="btn btn-outline btn-small" aria-label={`刪除 ${label}`} onClick={() => setConfirming(true)}>
        刪除
      </button>
    </span>
  );
}

/** 夾娃娃高手：工作人員直接替選手加減分 */
export function StaffBoards({ board }: { board: StaffBoard }) {
  const { can } = useStaff();
  const { seasonId, field: seasonField } = useBoardSeason();
  const [player, setPlayer] = useState<StaffPlayer | null>(null);
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [points, setPoints] = useState('');
  const [done, setDone] = useState<string | null>(null);
  /** 正在修改的紀錄；null 表示表單是新增 */
  const [editing, setEditing] = useState<BoardLedger['adjustments'][number] | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  /** 按「編輯」後把表單捲回視窗裡，游標放在第一個欄位 */
  const focusForm = () =>
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      formRef.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    });

  const ledger = useResource<BoardLedger>(seasonId && player ? `/staff/seasons/${seasonId}/boards/${board}/points/${player.id}` : null);
  const recent = useResource<RecentRow[]>(seasonId ? `/staff/seasons/${seasonId}/boards/${board}/adjustments` : null);

  const save = useAction(async () => {
    if (!seasonId || !player) return;
    const next = editing
      ? await patch<BoardLedger>(`/staff/seasons/${seasonId}/boards/${board}/points/${editing.id}`, { delta: Number(delta), reason })
      : await post<BoardLedger>(`/staff/seasons/${seasonId}/boards/${board}/points`, {
          userId: player.id,
          delta: Number(delta),
          reason,
          points: Number(points) || 0,
        });
    ledger.setData(next);
    void recent.reload();
    return next;
  });

  const remove = useAction(async (id: number) => {
    if (!seasonId) return;
    const next = await del<BoardLedger>(`/staff/seasons/${seasonId}/boards/${board}/points/${id}`);
    ledger.setData(next);
    void recent.reload();
    setDone(`已刪除 ${next.user.displayName} 的一筆${STAFF_BOARD_LABELS[board]}紀錄，目前 ${next.total} 分。`);
  });

  const resetForm = () => {
    setEditing(null);
    setDelta('');
    setReason('');
    setPoints('');
    save.setError(null);
  };

  const close = () => {
    setPlayer(null);
    remove.setError(null);
    resetForm();
  };

  const startEdit = (r: BoardLedger['adjustments'][number]) => {
    setEditing(r);
    setDelta(String(r.delta));
    setReason(r.reason);
    setPoints('');
    save.setError(null);
    focusForm();
  };

  const amount = Number(delta);
  const pointAmount = points.trim() ? Number(points) : 0;
  const pointsValid = Number.isInteger(pointAmount) && pointAmount >= 0 && pointAmount <= 1000;
  const shown = ledger.data && player && ledger.data.user.id === player.id && ledger.data.board === board ? ledger.data : null;
  const label = STAFF_BOARD_LABELS[board];

  return (
    <>
      <p className="muted">{label}的積分由工作人員手動登記，不會影響賽事積分與戰隊積分。每個賽季分開計算。</p>

      {seasonField}

      <PlayerFinder
        paused={player !== null}
        onPick={(p) => {
          setPlayer(p);
          setDone(null);
        }}
      />

      {done && (
        <p className="notice" role="status">
          {done}
        </p>
      )}

      <FormDialog open={player !== null} wide title={player ? `${label}｜${player.displayName}` : label} onClose={close}>
        {ledger.loading && !shown && <Loading label="正在載入積分" />}
        {ledger.error && !ledger.loading && <ErrorNote message={ledger.error} onRetry={ledger.reload} />}
        {shown && (
          <>
            <p className="muted">
              <span className="num">{shown.user.memberNo}</span>
              {shown.user.teamName ? `　${shown.user.teamName}` : ''}
            </p>
            <div className={styles.counts}>
              <div className={styles.count}>
                <span className={`${styles.countValue} num`}>{shown.total}</span>
                <span className={styles.countLabel}>{label}積分</span>
              </div>
            </div>
            <form
              ref={formRef}
              style={{ scrollMarginTop: '5rem' }}
              className="form-grid"
              onSubmit={async (e) => {
                e.preventDefault();
                const wasEditing = editing !== null;
                const next = await save.run();
                if (next && wasEditing) {
                  setDone(`已修改 ${next.user.displayName} 的${label}紀錄，目前 ${next.total} 分。`);
                  resetForm();
                } else if (next) {
                  setDone(
                    `${next.user.displayName} 的${label}已${amount > 0 ? '加' : '扣'} ${Math.abs(amount)} 分，目前 ${next.total} 分。` +
                      (pointAmount > 0 ? `同時發放 ${pointAmount} 點，點數餘額 ${next.user.pointBalance} 點。` : ''),
                  );
                  close();
                }
              }}
            >
              <div className="cluster">
                <label className="field">
                  <span className="field-label">增減分數</span>
                  <input className="input num" inputMode="text" value={delta} required data-autofocus="" placeholder="例如 3 或 -5" onChange={(e) => setDelta(e.target.value)} />
                </label>
                <label className="field" style={{ flex: '1 1 16rem' }}>
                  <span className="field-label">原因</span>
                  <input
                    className="input"
                    value={reason}
                    maxLength={200}
                    required
                    placeholder={board === 'claw' ? '例如：夾到 3 隻娃娃' : '例如：抽中 A 賞'}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
              </div>
              {editing && (
                <p className="notice" style={{ gridColumn: '1 / -1' }}>
                  正在修改 {formatDate(editing.createdAt)} {formatTime(editing.createdAt)} 的紀錄（原本 {signed(editing.delta)} 分）。
                  {editing.points ? `當時同步發的 ${editing.points} 點不會跟著改。` : ''}
                </p>
              )}
              <p className="field-hint">正數加分，負數扣分。不能扣到 0 以下，每一次都會留下紀錄。</p>
              {!editing && (
              <label className="field" style={{ maxWidth: '16rem' }}>
                <span className="field-label">同步發放點數</span>
                <input
                  className="input num"
                  inputMode="numeric"
                  value={points}
                  placeholder="不發點數就留空"
                  aria-describedby="board-points-hint"
                  onChange={(e) => setPoints(e.target.value)}
                />
                <span id="board-points-hint" className="field-hint">
                  點數商城的點數，和{label}積分分開設定；一次最多 1000 點。目前餘額 {shown.user.pointBalance} 點。
                </span>
              </label>
              )}
              <div className="cluster">
                <button type="submit" className="btn" disabled={save.pending || !Number.isInteger(amount) || amount === 0 || !reason.trim() || (!editing && !pointsValid)}>
                  {editing ? '儲存修改' : amount < 0 ? '扣分' : '加分'}
                  {!editing && pointAmount > 0 && pointsValid ? `並發 ${pointAmount} 點` : ''}
                </button>
                {editing && (
                  <button type="button" className="btn btn-outline btn-small" onClick={resetForm}>
                    取消修改
                  </button>
                )}
              </div>
              {save.error && <ErrorNote message={save.error} />}
            </form>
            {shown.adjustments.length > 0 && (
              <div className="table-scroll table-stack">
                <table className="table">
                  <caption className="section-title">這位選手的紀錄</caption>
                  <thead>
                    <tr>
                      <th scope="col">時間</th>
                      <th scope="col">分數</th>
                      <th scope="col">點數</th>
                      <th scope="col">原因</th>
                      <th scope="col">操作者</th>
                      <th scope="col">
                        <span className="visually-hidden">操作</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.adjustments.map((r) => (
                      <tr key={r.id} className={editing?.id === r.id ? styles.editingRow : undefined}>
                        <td className="num" data-label="時間">
                          {formatDate(r.createdAt)} {formatTime(r.createdAt)}
                        </td>
                        <td className="num" data-label="分數">
                          {signed(r.delta)}
                        </td>
                        <td className="num" data-label="點數">
                          {r.points ? `+${r.points}` : '—'}
                        </td>
                        <td data-label="原因">{r.reason}</td>
                        <td data-label="操作者">{r.staffName}</td>
                        <td data-label="操作">
                          <RecordActions
                            label={`${formatDate(r.createdAt)} ${signed(r.delta)} 分`}
                            editing={editing?.id === r.id}
                            pending={remove.pending}
                            onEdit={() => startEdit(r)}
                            onDelete={() => remove.run(r.id)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {remove.error && <ErrorNote message={remove.error} />}
                <p className="field-hint">修改或刪除都會記在稽核報表。當時同步發出的點數不會跟著改或收回，需要的話請到商城點數調整。</p>
              </div>
            )}
          </>
        )}
      </FormDialog>

      <section className="section">
        <h2 className="section-title">最近 5 筆{label}紀錄</h2>
        {recent.loading && !recent.data && <Loading />}
        {recent.error && <ErrorNote message={recent.error} onRetry={recent.reload} />}
        {recent.data && recent.data.length === 0 && <p className="muted">這個賽季還沒有{label}的紀錄。</p>}
        {recent.data && recent.data.length > 0 && (
          <ol className={styles.audit}>
            {recent.data.map((r) => (
              <li key={r.id}>
                <div>
                  <button
                    type="button"
                    className={`btn-link ${styles.recentName}`}
                    aria-haspopup="dialog"
                    onClick={() => {
                      setPlayer({ id: r.userId, displayName: r.userName, memberNo: '', teamName: null });
                      setDone(null);
                    }}
                  >
                    {r.userName}
                  </button>
                  <span>{`　${signed(r.delta)} 分${r.points ? `，點數 +${r.points}` : ''}：${r.reason}`}</span>
                </div>
                <div className="muted">
                  {r.staffName}　{formatDate(r.createdAt)} {formatTime(r.createdAt)}
                </div>
              </li>
            ))}
          </ol>
        )}
        {recent.data && recent.data.length > 0 && can('admin') && (
          <p className={styles.auditMore}>
            <Link to={`/admin/audit?category=board-points${seasonId ? `&seasonId=${seasonId}` : ''}`}>在稽核報表查看全部</Link>
          </p>
        )}
      </section>
    </>
  );
}
