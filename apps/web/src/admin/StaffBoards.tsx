import { STAFF_BOARD_LABELS, STAFF_BOARDS, type Season, type StaffBoard } from '@funplanet/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Outlet } from 'react-router';
import { FormDialog } from '../components/FormDialog';
import { ScannerCamera } from '../components/ScannerCamera';
import { ErrorNote, Loading } from '../components/marks';
import { errorMessage, post } from '../lib/api';
import { useApp } from '../lib/app';
import { formatDate, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './admin.module.css';
import { useStaff } from './staff';

interface StaffPlayer {
  id: number;
  memberNo: string;
  displayName: string;
  teamName: string | null;
}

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

/** 排行榜：賽季設定（排名圖、名額）與夾娃娃高手、一番賞達人的積分放在同一頁 */
export function Leaderboards() {
  const { can } = useStaff();
  const tabs = [...(can('admin') ? [{ to: 'seasons', label: '賽季' }] : []), ...STAFF_BOARDS.map((b) => ({ to: b, label: STAFF_BOARD_LABELS[b] }))];
  return (
    <div className="page-wide">
      <h1 className="page-title">排行榜</h1>
      <nav className="tabs" aria-label="排行榜">
        {tabs.map((tab) => (
          <NavLink key={tab.to} to={tab.to} className="tab" end>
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

/** 夾娃娃高手、一番賞達人：工作人員直接替選手加減分 */
export function StaffBoards({ board }: { board: StaffBoard }) {
  const { config } = useApp();
  const { can } = useStaff();
  const seasons = useResource<Season[]>('/staff/seasons');
  const [seasonId, setSeasonId] = useState(config.currentSeasonId);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [player, setPlayer] = useState<StaffPlayer | null>(null);
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [points, setPoints] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const lastScan = useRef<{ code: string; at: number } | null>(null);
  const dialogOpen = useRef(false);
  dialogOpen.current = player !== null;

  const lookup = useCallback(async (raw: string) => {
    const code = raw.trim();
    if (!code || dialogOpen.current) return;
    if (lastScan.current?.code === code && Date.now() - lastScan.current.at < REPEAT_MS) return;
    lastScan.current = { code, at: Date.now() };
    try {
      const found = await post<StaffPlayer>('/staff/players/lookup', { code });
      setScanError(null);
      setDone(null);
      setPlayer(found);
      navigator.vibrate?.(60);
    } catch (err) {
      setScanError(errorMessage(err));
      navigator.vibrate?.([40, 60, 40]);
    }
  }, []);

  const players = useResource<StaffPlayer[]>(query ? `/staff/players?q=${encodeURIComponent(query)}` : null);
  const ledger = useResource<BoardLedger>(seasonId && player ? `/staff/seasons/${seasonId}/boards/${board}/points/${player.id}` : null);
  const recent = useResource<RecentRow[]>(seasonId ? `/staff/seasons/${seasonId}/boards/${board}/adjustments` : null);

  useEffect(() => {
    if (!seasonId && seasons.data?.[0]) setSeasonId(seasons.data[0].id);
  }, [seasonId, seasons.data]);

  const save = useAction(async () => {
    if (!seasonId || !player) return;
    const next = await post<BoardLedger>(`/staff/seasons/${seasonId}/boards/${board}/points`, {
      userId: player.id,
      delta: Number(delta),
      reason,
      points: Number(points) || 0,
    });
    ledger.setData(next);
    void recent.reload();
    return next;
  });

  const close = () => {
    setPlayer(null);
    setDelta('');
    setReason('');
    setPoints('');
  };

  const amount = Number(delta);
  const pointAmount = points.trim() ? Number(points) : 0;
  const pointsValid = Number.isInteger(pointAmount) && pointAmount >= 0 && pointAmount <= 1000;
  const shown = ledger.data && player && ledger.data.user.id === player.id && ledger.data.board === board ? ledger.data : null;
  const label = STAFF_BOARD_LABELS[board];

  return (
    <>
      <p className="muted">{label}的積分由工作人員手動登記，不會影響賽事積分與戰隊積分。每個賽季分開計算。</p>

      {(seasons.data?.length ?? 0) > 1 && (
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
      )}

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
        <p className="field-hint">也可以請選手打開「我的」頁面出示會員碼，掃到就會直接開啟加分視窗。掃碼槍可以直接輸入到上面的搜尋框。</p>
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
              <button
                type="button"
                className="btn-link"
                aria-haspopup="dialog"
                onClick={() => {
                  setPlayer(p);
                  setDone(null);
                }}
              >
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
              className="form-grid"
              onSubmit={async (e) => {
                e.preventDefault();
                const next = await save.run();
                if (next) {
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
              <p className="field-hint">正數加分，負數扣分。不能扣到 0 以下，每一次都會留下紀錄。</p>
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
                  積分商城的點數，和{label}積分分開設定；一次最多 1000 點。目前餘額 {shown.user.pointBalance} 點。
                </span>
              </label>
              <button type="submit" className="btn" disabled={save.pending || !Number.isInteger(amount) || amount === 0 || !reason.trim() || !pointsValid}>
                {amount < 0 ? '扣分' : '加分'}
                {pointAmount > 0 && pointsValid ? `並發 ${pointAmount} 點` : ''}
              </button>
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
                    </tr>
                  </thead>
                  <tbody>
                    {shown.adjustments.map((r) => (
                      <tr key={r.id}>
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
                      </tr>
                    ))}
                  </tbody>
                </table>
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
                  <strong>{r.userName}</strong>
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
