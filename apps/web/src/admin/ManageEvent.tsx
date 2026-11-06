import { ENTRY_STATUS_LABELS, FORMAT_LABELS, type EventBoard, type EventState, type StaffEventDetail, type StaffEventEntry } from '@funplanet/shared';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { BoardView } from '../components/Board';
import { ErrorNote, Loading, StatusMark } from '../components/marks';
import { api, post } from '../lib/api';
import { formatDay, formatFee, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { useStaff } from './staff';
import styles from './admin.module.css';

interface PlayerHit {
  id: number;
  memberNo: string;
  displayName: string;
  teamName: string | null;
}

function Counts({ e }: { e: StaffEventDetail }) {
  const items = [
    { label: '正取', value: `${e.confirmed}/${e.capacity}` },
    { label: '候補', value: e.waitlisted },
    { label: '已報到', value: e.checkedIn },
    { label: '保留席位', value: e.entries.filter((x) => x.reserved && x.status === 'confirmed').length },
  ];
  return (
    <div className={styles.counts}>
      {items.map((i) => (
        <span key={i.label} className={styles.count}>
          <span className={`${styles.countValue} num`}>{i.value}</span>
          <span className={styles.countLabel}>{i.label}</span>
        </span>
      ))}
    </div>
  );
}

function StateActions({ e, onChange }: { e: StaffEventDetail; onChange: (d: StaffEventDetail) => void }) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const act = useAction((path: string, body?: unknown) => post<StaffEventDetail>(`/staff/events/${e.id}/${path}`, body));
  const run = async (path: string, body?: unknown) => {
    const d = await act.run(path, body);
    if (d) {
      onChange(d);
      setConfirmCancel(false);
    }
  };
  const to = (state: EventState) => run('state', { state });
  const ready = e.entries.filter((x) => x.status === 'confirmed' && (x.checkedInAt || x.reserved)).length;

  return (
    <div className="stack">
      <div className="cluster">
        {e.state === 'draft' && (
          <button type="button" className="btn" disabled={act.pending} onClick={() => to('registration')}>
            開放報名
          </button>
        )}
        {e.state === 'registration' && (
          <button type="button" className="btn" disabled={act.pending} onClick={() => to('check_in')}>
            截止報名，開始報到
          </button>
        )}
        {(e.state === 'registration' || e.state === 'check_in') && (
          <button type="button" className={e.state === 'check_in' ? 'btn' : 'btn btn-outline'} disabled={act.pending || ready < 2} onClick={() => run('start')}>
            產生賽程並開賽（{ready} 人）
          </button>
        )}
        {e.state === 'check_in' && (
          <button type="button" className="btn btn-outline" disabled={act.pending} onClick={() => to('registration')}>
            重新開放報名
          </button>
        )}
        {e.state === 'registration' && (
          <button type="button" className="btn-link" disabled={act.pending} onClick={() => to('draft')}>
            改回未公開
          </button>
        )}
        {e.state === 'running' && (
          <button type="button" className="btn btn-outline" disabled={act.pending} onClick={() => run('reopen-check-in')}>
            重新開放報到
          </button>
        )}
        {['draft', 'registration', 'check_in'].includes(e.state) &&
          (confirmCancel ? (
            <>
              <span>取消後會通知所有報名者，無法復原。</span>
              <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => to('cancelled')}>
                確定取消賽事
              </button>
              <button type="button" className="btn-link" onClick={() => setConfirmCancel(false)}>
                保留賽事
              </button>
            </>
          ) : (
            <button type="button" className="btn-link" onClick={() => setConfirmCancel(true)}>
              取消賽事
            </button>
          ))}
      </div>
      {(e.state === 'registration' || e.state === 'check_in') && (
        <p className="field-hint">開賽時只有已報到或保留席位的正取會上場；未報到的正取記為未到，空位由已報到的候補依序遞補。</p>
      )}
      {act.error && <ErrorNote message={act.error} />}
    </div>
  );
}

function EntryRow({ entry, e, onChange }: { entry: StaffEventEntry; e: StaffEventDetail; onChange: (d: StaffEventDetail) => void }) {
  const { can } = useStaff();
  const [confirm, setConfirm] = useState(false);
  const act = useAction((path: string, body?: unknown) => post<StaffEventDetail>(`/staff/entries/${entry.id}/${path}`, body));
  const run = async (path: string, body?: unknown) => {
    const d = await act.run(path, body);
    if (d) onChange(d);
  };
  const beforeStart = e.state === 'registration' || e.state === 'check_in';
  const active = entry.status === 'confirmed' || entry.status === 'waitlisted';
  const waitIndex = e.entries.filter((x) => x.status === 'waitlisted').findIndex((x) => x.id === entry.id);

  return (
    <tr className={active ? undefined : styles.dim}>
      <td data-label="選手">
        <strong>{entry.name}</strong>
        <br />
        <span className="muted num">{entry.memberNo}</span>
        {entry.teamName && <span className="muted">　{entry.teamName}</span>}
      </td>
      <td data-label="狀態">
        {entry.status === 'waitlisted' ? `候補 ${waitIndex + 1}` : ENTRY_STATUS_LABELS[entry.status]}
        {entry.reserved && entry.status === 'confirmed' && <span className="muted">　保留</span>}
      </td>
      <td className="num" data-label="報到">
        {entry.checkedInAt ? formatTime(entry.checkedInAt) : '—'}
      </td>
      {e.state === 'finished' && (
        <td className="num" data-label="名次">
          {entry.finalRank ?? '—'}
        </td>
      )}
      {e.state === 'finished' && (
        <td className="num" data-label="積分">
          {entry.points ?? '—'}
        </td>
      )}
      <td>
        {can('staff') && active && (e.state === 'check_in' || e.state === 'registration') && (
          <div className={styles.rowActions}>
            {entry.checkedInAt ? (
              beforeStart && (
                <button type="button" className="btn-link" disabled={act.pending} onClick={() => run('undo-check-in')}>
                  撤銷報到
                </button>
              )
            ) : (
              <button type="button" className="btn btn-small" disabled={act.pending} onClick={() => run('check-in')}>
                報到
              </button>
            )}
            {beforeStart && entry.status === 'confirmed' && (
              <button type="button" className="btn-link" disabled={act.pending} onClick={() => run('reserve', { reserved: !entry.reserved })}>
                {entry.reserved ? '取消保留' : '保留席位'}
              </button>
            )}
            {beforeStart &&
              (confirm ? (
                <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => run('cancel')}>
                  確定取消報名
                </button>
              ) : (
                <button type="button" className="btn-link" onClick={() => setConfirm(true)}>
                  取消報名
                </button>
              ))}
          </div>
        )}
        {act.error && <p className="field-hint">{act.error}</p>}
      </td>
    </tr>
  );
}

function AddPlayer({ e, onChange }: { e: StaffEventDetail; onChange: (d: StaffEventDetail) => void }) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [reserved, setReserved] = useState(false);
  const hits = useResource<PlayerHit[]>(query ? `/staff/players?q=${encodeURIComponent(query)}` : null);
  const add = useAction((userId: number) => post<StaffEventDetail>(`/staff/events/${e.id}/entries`, { userId, reserved }));
  const entered = new Map<number, number>();
  for (const x of e.entries) if (x.status !== 'cancelled') entered.set(x.userId, (entered.get(x.userId) ?? 0) + 1);
  const maxEntries = e.formatOptions.maxEntries;

  return (
    <div className="stack">
      <form
        className={styles.toolbar}
        onSubmit={(ev) => {
          ev.preventDefault();
          setQuery(q.trim());
        }}
      >
        <label className="field">
          <span className="field-label">搜尋選手</span>
          <input className="input" value={q} placeholder="名稱、選手編號或 Email" onChange={(ev) => setQ(ev.target.value)} />
        </label>
        <button type="submit" className="btn btn-outline" disabled={!q.trim()}>
          搜尋
        </button>
        <label className="check">
          <input type="checkbox" checked={reserved} onChange={(ev) => setReserved(ev.target.checked)} />
          加入時保留席位
        </label>
      </form>
      {hits.loading && <Loading />}
      {hits.data && hits.data.length === 0 && <p className="muted">找不到符合的選手。選手需要先登入網站一次才會有帳號。</p>}
      {hits.data && hits.data.length > 0 && (
        <ul>
          {hits.data.map((p) => (
            <li key={p.id} className="cluster">
              <span>
                <strong>{p.displayName}</strong> <span className="muted num">{p.memberNo}</span>
                {p.teamName && <span className="muted">　{p.teamName}</span>}
              </span>
              {(entered.get(p.id) ?? 0) >= maxEntries ? (
                <span className="muted">{maxEntries > 1 ? `已報名 ${maxEntries} 次` : '已在名單中'}</span>
              ) : (
                <button
                  type="button"
                  className="btn-link"
                  disabled={add.pending}
                  onClick={async () => {
                    const d = await add.run(p.id);
                    if (d) onChange(d);
                  }}
                >
                  {entered.has(p.id) ? `買命：再加一次（已報名 ${entered.get(p.id)} 次）` : '加入名單'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {add.error && <ErrorNote message={add.error} />}
    </div>
  );
}

function LiveBoard({ e, onFinished }: { e: StaffEventDetail; onFinished: (d: StaffEventDetail) => void }) {
  const running = e.state === 'running';
  const board = useResource<EventBoard & { canFinish: boolean }>(`/staff/events/${e.id}/board`, { pollMs: running ? 3000 : undefined });
  const finish = useAction(() => post<StaffEventDetail>(`/staff/events/${e.id}/finish`));
  return (
    <section className="section">
      <h2 className="section-title">賽程</h2>
      {running && board.data && (
        <div className="cluster" style={{ marginBottom: 'var(--space-4)' }}>
          <button
            type="button"
            className="btn"
            disabled={!board.data.canFinish || finish.pending}
            onClick={async () => {
              const d = await finish.run();
              if (d) onFinished(d);
            }}
          >
            結算名次並結束賽事
          </button>
          {!board.data.canFinish && <span className="muted">所有場次完賽後才能結束。</span>}
        </div>
      )}
      {finish.error && <ErrorNote message={finish.error} />}
      {board.data ? <BoardView board={board.data} matchHref={(m) => (m.isBye || !m.player1 || !m.player2 ? undefined : `/admin/matches/${m.id}`)} /> : <Loading />}
    </section>
  );
}

export function ManageEvent() {
  const { id } = useParams();
  const { can } = useStaff();
  const [showCancelled, setShowCancelled] = useState(false);
  const res = useResource<StaffEventDetail>(`/staff/events/${id}`, { pollMs: 10000 });
  const exportRoster = useAction(async () => {
    const text = await api<string>(`/staff/events/${id}/roster.txt`);
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${res.data?.name ?? '賽事'}-參賽名單.txt`;
    a.click();
    URL.revokeObjectURL(url);
  });

  if (!res.data) return <div className="page">{res.error ? <ErrorNote message={res.error} onRetry={res.reload} /> : <Loading />}</div>;
  const e = res.data;
  const staff = can('staff');
  const list = e.entries.filter((x) => showCancelled || x.status === 'confirmed' || x.status === 'waitlisted');
  const order = { confirmed: 0, waitlisted: 1, no_show: 2, cancelled: 3 } as const;
  const sorted = [...list].sort((a, b) =>
    e.state === 'finished' && a.finalRank && b.finalRank ? a.finalRank - b.finalRank : order[a.status] - order[b.status] || a.position - b.position,
  );

  return (
    <div className="page-wide">
      <p className="muted">
        <Link to="/admin">今日賽事</Link>
      </p>
      <h1 className="page-title">{e.name}</h1>
      <p className="cluster">
        <StatusMark state={e.state} />
        <span>
          {formatDay(e.startsAt)} {formatTime(e.startsAt)}
        </span>
        <span>
          {FORMAT_LABELS[e.format]}　先得 {e.formatOptions.pointsToWin} 分　{formatFee(e.entryFee)}
          {e.formatOptions.maxEntries > 1 && `　買命：每人最多 ${e.formatOptions.maxEntries} 次`}
        </span>
      </p>
      <div className="cluster" style={{ marginTop: 'var(--space-3)' }}>
        {staff && e.state !== 'finished' && e.state !== 'cancelled' && <Link to={`/admin/events/${e.id}/edit`}>編輯賽事</Link>}
        {e.state !== 'draft' && <Link to={`/events/${e.id}`}>選手看到的頁面</Link>}
        {staff && (e.state === 'registration' || e.state === 'check_in') && (
          <Link className="btn" to={`/admin/events/${e.id}/scan`}>
            掃碼報到
          </Link>
        )}
        {staff && e.state !== 'draft' && e.state !== 'cancelled' && (
          <button type="button" className="btn-link" disabled={exportRoster.pending} onClick={() => exportRoster.run()}>
            匯出參賽名單
          </button>
        )}
      </div>
      {exportRoster.error && <ErrorNote message={exportRoster.error} />}

      <Counts e={e} />
      {staff && <StateActions e={e} onChange={res.setData} />}

      {(e.state === 'running' || e.state === 'finished') && <LiveBoard e={e} onFinished={res.setData} />}

      <section className="section">
        <div className="cluster">
          <h2 className="section-title">報名名單</h2>
          <label className="check">
            <input type="checkbox" checked={showCancelled} onChange={(ev) => setShowCancelled(ev.target.checked)} />
            顯示已取消與未到
          </label>
        </div>
        {sorted.length === 0 ? (
          <p className="muted">還沒有人報名。</p>
        ) : (
          <div className="table-scroll table-stack">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">選手</th>
                  <th scope="col">狀態</th>
                  <th scope="col">報到</th>
                  {e.state === 'finished' && <th scope="col">名次</th>}
                  {e.state === 'finished' && <th scope="col">積分</th>}
                  <th scope="col">
                    <span className="visually-hidden">操作</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((entry) => (
                  <EntryRow key={entry.id} entry={entry} e={e} onChange={res.setData} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {staff && ['draft', 'registration', 'check_in'].includes(e.state) && (
        <section className="section">
          <h2 className="section-title">代為報名</h2>
          <AddPlayer e={e} onChange={res.setData} />
        </section>
      )}
    </div>
  );
}
