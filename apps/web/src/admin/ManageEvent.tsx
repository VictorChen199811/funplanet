import { isOwnerAccount, isTeamFormat, DEFAULT_HEAT_ADVANCE, DEFAULT_HEAT_SIZE, DEFAULT_TEAM_SIZE, ENTRY_STATUS_LABELS, FORMAT_LABELS, GAME_LABELS, MAX_EVENT_PHOTOS, type EventBoard, type EventState, type LateEntryStatus, type ReplacementStatus, type StaffEventDetail, type StaffEventEntry } from '@funplanet/shared';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { AdminBoard } from './AdminBoard';
import { EventDraw } from './EventDraw';
import { EventBetting } from './EventBetting';
import { FinalPair } from './FinalPair';
import { Squads } from './Squads';
import { ErrorNote, Loading, StatusMark } from '../components/marks';
import { api, del, post } from '../lib/api';
import { formatDay, formatFee, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { useLiveReload } from '../lib/useLiveReload';
import { useStaff, useStaffFeatures } from './staff';
import styles from './admin.module.css';

interface PlayerHit {
  id: number;
  memberNo: string;
  displayName: string;
  teamName: string | null;
}

function Counts({ e }: { e: StaffEventDetail }) {
  const items = [
    { label: '正取', value: e.teamSize ? `${e.confirmed}/${e.seats} 人（${e.capacity} 隊）` : `${e.confirmed}/${e.capacity}` },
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
  const { can } = useStaff();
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
        {can('staff') && e.state === 'draft' && (
          <button type="button" className="btn" disabled={act.pending} onClick={() => to('registration')}>
            開放報名
          </button>
        )}
        {can('staff') && e.state === 'registration' && (
          <button type="button" className="btn" disabled={act.pending} onClick={() => to('check_in')}>
            截止報名，開始報到
          </button>
        )}
        {(e.state === 'registration' || e.state === 'check_in') && (
          <button type="button" className={e.state === 'check_in' ? 'btn' : 'btn btn-outline'} disabled={act.pending || ready < 2} onClick={() => run('start')}>
            產生賽程並開賽（{ready} 人{isTeamFormat(e.format) && `，${e.squads.filter((s) => s.members.length > 0).length} 隊`}）
          </button>
        )}
        {can('staff') && e.state === 'check_in' && (
          <button type="button" className="btn btn-outline" disabled={act.pending} onClick={() => to('registration')}>
            重新開放報名
          </button>
        )}
        {can('staff') && e.state === 'registration' && (
          <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => to('draft')}>
            改回未公開
          </button>
        )}
        {can('staff') && e.state === 'running' && (
          <button type="button" className="btn btn-outline" disabled={act.pending} onClick={() => run('reopen-check-in')}>
            重新開放報到
          </button>
        )}
        {can('staff') && ['draft', 'registration', 'check_in'].includes(e.state) &&
          (confirmCancel ? (
            <>
              <span>取消後會通知所有報名者，無法復原。</span>
              <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => to('cancelled')}>
                確定取消賽事
              </button>
              <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirmCancel(false)}>
                保留賽事
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirmCancel(true)}>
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
  const { can, canCheckIn } = useStaff();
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
        <div className="cell-lines">
          <strong>{entry.name}</strong>
          <br />
          <span className="muted num">{entry.memberNo}</span>
          {entry.teamName && <span className="muted">　{entry.teamName}</span>}
        </div>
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
        {can('referee') && active && beforeStart && (
          <div className={styles.rowActions}>
            {canCheckIn &&
              (entry.checkedInAt ? (
                <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => run('undo-check-in')}>
                  取消報到
                </button>
              ) : (
                <button type="button" className="btn btn-small" disabled={act.pending} onClick={() => run('check-in')}>
                  報到
                </button>
              ))}
            {can('referee') && beforeStart && entry.status === 'confirmed' && (
              <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => run('reserve', { reserved: !entry.reserved })}>
                {entry.reserved ? '取消保留' : '保留席位'}
              </button>
            )}
            {can('referee') && beforeStart &&
              (confirm ? (
                <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => run('cancel')}>
                  確定取消報名
                </button>
              ) : (
                <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirm(true)}>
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

function AddPlayer({ e, onChange, late = false }: { e: StaffEventDetail; onChange: (d: StaffEventDetail) => void; late?: boolean }) {
  const { can } = useStaff();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [reserved, setReserved] = useState(false);
  const hits = useResource<PlayerHit[]>(query ? `/staff/players?q=${encodeURIComponent(query)}` : null);
  const add = useAction((userId: number) =>
    late ? post<StaffEventDetail>(`/staff/events/${e.id}/late-entry`, { userId }) : post<StaffEventDetail>(`/staff/events/${e.id}/entries`, { userId, reserved }),
  );
  const entered = new Map<number, number>();
  for (const x of e.entries) if (x.status !== 'cancelled') entered.set(x.userId, (entered.get(x.userId) ?? 0) + 1);
  // 現場補報時，記為未到的報名會直接沿用
  const noShow = new Set(e.entries.filter((x) => x.status === 'no_show').map((x) => x.userId));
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
        {can('referee') && !late && <label className="check">
          <input type="checkbox" checked={reserved} onChange={(ev) => setReserved(ev.target.checked)} />
          加入時保留席位
        </label>}
      </form>
      {hits.loading && <Loading />}
      {hits.error && <ErrorNote message={hits.error} />}
      {hits.data && hits.data.length === 0 && <p className="muted">找不到符合的選手。選手需要先登入網站一次才會有帳號。</p>}
      {hits.data && hits.data.length > 0 && (
        <ul>
          {hits.data.map((p) => (
            <li key={p.id} className="cluster">
              <span>
                <strong>{p.displayName}</strong> <span className="muted num">{p.memberNo}</span>
                {p.teamName && <span className="muted">　{p.teamName}</span>}
              </span>
              {(entered.get(p.id) ?? 0) >= maxEntries && !(late && noShow.has(p.id)) ? (
                <span className="muted">{maxEntries > 1 ? `已報名 ${maxEntries} 次` : '已在名單中'}</span>
              ) : (
                <button
                  type="button"
                  className="btn btn-outline btn-small"
                  disabled={add.pending}
                  onClick={async () => {
                    const d = await add.run(p.id);
                    if (d) onChange(d);
                  }}
                >
                  {late
                    ? noShow.has(p.id)
                      ? '補進賽程（原報名記為未到）'
                      : entered.has(p.id)
                        ? `買命補進賽程（已報名 ${entered.get(p.id)} 次）`
                        : '補進賽程'
                    : entered.has(p.id)
                      ? `買命：再加一次（已報名 ${entered.get(p.id)} 次）`
                      : '加入名單'}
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


/** 結算按鈕不能按時說明原因：還有幾場沒打完、幾場正在打 */
function FinishBlocked({ id, board }: { id: string; board: EventBoard }) {
  const games = [...board.matches.filter((m) => !m.isBye), ...board.heats];
  const left = games.filter((g) => g.status !== 'done');
  const live = left.filter((g) => g.status === 'live').length;
  return (
    <p id={id} className="field-hint">
      {left.length > 0 ? (
        <>
          還有 <strong className="num">{left.length}</strong> 場沒打完
          {live > 0 && (
            <>
              （<span className="num">{live}</span> 場進行中）
            </>
          )}
          。全部完賽後才能結算名次。
        </>
      ) : (
        '最後一場的結果還在更新，幾秒後再試一次。'
      )}
    </p>
  );
}

function LiveBoard({ e, onFinished }: { e: StaffEventDetail; onFinished: (d: StaffEventDetail) => void }) {
  const running = e.state === 'running';
  const board = useResource<EventBoard & { canFinish: boolean; lateEntry: LateEntryStatus | null; replacement: ReplacementStatus | null }>(`/staff/events/${e.id}/board`, { pollMs: running ? 3000 : undefined });
  const finish = useAction(() => post<StaffEventDetail>(`/staff/events/${e.id}/finish`));
  const boardView = board.data ? (
    <AdminBoard
      board={board.data}
      matchHref={(m) => (m.isBye || !m.player1 || !m.player2 ? undefined : `/admin/matches/${m.id}`)}
      heatHref={(h) => (h.status === 'pending' ? undefined : `/admin/heats/${h.id}`)}
    />
  ) : (
    <Loading />
  );
  if (e.state === 'finished') {
    const ranked = e.entries.filter((x) => x.status === 'confirmed' && x.finalRank).sort((a, b) => a.finalRank! - b.finalRank!);
    return (
      <section className="section">
        <h2 className="section-title">名次</h2>
        {ranked.length === 0 ? (
          <p className="muted">尚未結算名次。</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">名次</th>
                  <th scope="col">選手</th>
                  <th scope="col">積分</th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((entry) => (
                  <tr key={entry.id}>
                    <td className="num">{entry.finalRank}</td>
                    <td>
                      <strong>{entry.name}</strong>
                      <span className="muted num">　{entry.memberNo}</span>
                      {entry.teamName && <span className="muted">　{entry.teamName}</span>}
                    </td>
                    <td className="num">{entry.points ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <details style={{ marginTop: 'var(--space-5)' }}>
          <summary className="section-title">賽程結果</summary>
          {boardView}
        </details>
      </section>
    );
  }
  return (
    <section className="section">
      <h2 className="section-title">賽程</h2>
      {running && board.data && (
        <div className="stack" style={{ marginBottom: 'var(--space-4)' }}>
          <div className="cluster">
            <button
              type="button"
              className="btn"
              aria-describedby={board.data.canFinish ? undefined : 'finish-blocked'}
              disabled={!board.data.canFinish || finish.pending}
              onClick={async () => {
                const d = await finish.run();
                if (d) onFinished(d);
              }}
            >
              {finish.pending ? '結算中…' : '結算名次並結束賽事'}
            </button>
            {!board.data.canFinish && (
              <Link className="btn btn-outline" to="/admin/referee">
                前往判分
              </Link>
            )}
          </div>
          {!board.data.canFinish && <FinishBlocked id="finish-blocked" board={board.data} />}
        </div>
      )}
      {finish.error && <ErrorNote message={finish.error} />}
      {running && board.data?.lateEntry && (
        <LateEntry
          e={e}
          status={board.data.lateEntry}
          onChange={(d) => {
            onFinished(d);
            board.reload();
          }}
        />
      )}
      {running && board.data?.replacement && (
        <ReplacePlayer
          e={e}
          status={board.data.replacement}
          onChange={(d) => {
            onFinished(d);
            board.reload();
          }}
        />
      )}
      {boardView}
    </section>
  );
}

/** 已排好的賽程上，把還沒開打的選手換成另一位選手 */
function ReplacePlayer({ e, status, onChange }: { e: StaffEventDetail; status: ReplacementStatus; onChange: (d: StaffEventDetail) => void }) {
  const { can } = useStaff();
  const [open, setOpen] = useState(false);
  const [outgoing, setOutgoing] = useState<number | null>(null);
  const [done, setDone] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const hits = useResource<PlayerHit[]>(open && query ? `/staff/players?q=${encodeURIComponent(query)}` : null);
  const replace = useAction((userId: number) => post<StaffEventDetail>(`/staff/events/${e.id}/replace-entry`, { outgoingEntryId: outgoing, userId }));
  // 替換選手只開放管理員以上，裁判號看不到
  if (!can('admin')) return null;
  const out = status.outgoing.find((p) => p.entryId === outgoing) ?? null;
  const candidateIds = new Set(status.candidates.map((c) => c.userId));
  const run = async (userId: number, name: string) => {
    if (!out) return;
    const d = await replace.run(userId);
    if (d) {
      setDone(`已由 ${name} 換下 ${out.name}，${out.name} 記為未到。`);
      setOpen(false);
      setOutgoing(null);
      setQ('');
      setQuery('');
      onChange(d);
    }
  };
  const swapButton = (userId: number, name: string) => (
    <button type="button" className="btn btn-outline btn-small" disabled={!out || replace.pending} onClick={() => run(userId, name)}>
      {out ? `換上，取代 ${out.name}` : '換上'}
    </button>
  );

  return (
    <div className="stack" style={{ marginBottom: 'var(--space-5)' }}>
      <div className="cluster">
        <h3 className="section-title">替換選手</h3>
        {!open && status.outgoing.length > 0 && (
          <button type="button" className="btn btn-outline btn-small" onClick={() => { setOpen(true); setDone(''); }}>
            替換一位選手
          </button>
        )}
        {open && (
          <button type="button" className="btn btn-outline btn-small" onClick={() => setOpen(false)}>
            收起
          </button>
        )}
      </div>
      {done && (
        <p className="notice" role="status">
          {done}
        </p>
      )}
      <p className="field-hint">
        {status.outgoing.length > 0
          ? '把還沒開打的選手換成另一位選手，換上的人接手他所有的場次，換下的人記為未到。已開打過的選手不能換。'
          : '目前沒有可以替換的選手：賽程中的選手都已經開打過。'}
      </p>
      {open && (
        <div className="stack">
          <label className="field">
            <span className="field-label">換下的選手</span>
            <select className="input" value={outgoing ?? ''} onChange={(ev) => setOutgoing(ev.target.value ? Number(ev.target.value) : null)}>
              <option value="">請選擇</option>
              {status.outgoing.map((p) => (
                <option key={p.entryId} value={p.entryId}>
                  {p.name}
                  {p.teamName ? `（${p.teamName}）` : ''}
                </option>
              ))}
            </select>
          </label>
          <div className="stack">
            <span className="field-label">換上的選手</span>
            {status.candidates.length === 0 ? (
              <p className="muted">報名名單裡沒有不在賽程中的選手，可以在下面搜尋其他選手。</p>
            ) : (
              <ul>
                {status.candidates.map((c) => (
                  <li key={c.userId} className="cluster">
                    <span>
                      <strong>{c.name}</strong> <span className="muted num">{c.memberNo}</span>
                      {c.teamName && <span className="muted">　{c.teamName}</span>}
                      <span className="muted">　{ENTRY_STATUS_LABELS[c.status]}</span>
                    </span>
                    {swapButton(c.userId, c.name)}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <form
            className={styles.toolbar}
            onSubmit={(ev) => {
              ev.preventDefault();
              setQuery(q.trim());
            }}
          >
            <label className="field">
              <span className="field-label">搜尋其他選手</span>
              <input className="input" value={q} placeholder="名稱、選手編號或 Email" onChange={(ev) => setQ(ev.target.value)} />
            </label>
            <button type="submit" className="btn btn-outline" disabled={!q.trim()}>
              搜尋
            </button>
          </form>
          {hits.loading && <Loading />}
          {hits.error && <ErrorNote message={hits.error} />}
          {hits.data && hits.data.length === 0 && <p className="muted">找不到符合的選手。選手需要先登入網站一次才會有帳號。</p>}
          {hits.data && hits.data.length > 0 && (
            <ul>
              {hits.data
                .filter((p) => !candidateIds.has(p.id))
                .map((p) => (
                  <li key={p.id} className="cluster">
                    <span>
                      <strong>{p.displayName}</strong> <span className="muted num">{p.memberNo}</span>
                      {p.teamName && <span className="muted">　{p.teamName}</span>}
                    </span>
                    {swapButton(p.id, p.displayName)}
                  </li>
                ))}
            </ul>
          )}
          {!out && <p className="field-hint">先選擇換下的選手。</p>}
          {replace.error && <ErrorNote message={replace.error} />}
        </div>
      )}
    </div>
  );
}

/** 單淘汰開賽後現場補報：選手直接報到，填進首輪輪空位 */
function LateEntry({ e, status, onChange }: { e: StaffEventDetail; status: LateEntryStatus; onChange: (d: StaffEventDetail) => void }) {
  const { can } = useStaff();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState('');
  // 現場補報只開放管理員以上，裁判號看不到
  if (!can('admin')) return null;
  return (
    <div className="stack" style={{ marginBottom: 'var(--space-5)' }}>
      <div className="cluster">
        <h3 className="section-title">現場補報</h3>
        {status.available && !open && (
          <button type="button" className="btn btn-outline btn-small" onClick={() => { setOpen(true); setDone(''); }}>
            補一位選手進賽程
          </button>
        )}
        {open && (
          <button type="button" className="btn btn-outline btn-small" onClick={() => setOpen(false)}>
            收起
          </button>
        )}
      </div>
      {done && (
        <p className="notice" role="status">
          {done}
        </p>
      )}
      {status.available ? (
        <p className="field-hint">
          還有輪空位可以補。補進來的選手直接報到，第一輪對上 <strong>{status.opponent}</strong>（原本輪空），已打的場次不變。報名後沒來、記為未到的選手也從這裡補。
        </p>
      ) : (
        <p className="field-hint">目前無法現場補報：{status.reason}。</p>
      )}
      {status.available && open && (
        <AddPlayer
          e={e}
          late
          onChange={(d) => {
            setOpen(false);
            setDone(`已補進賽程，第一輪對上 ${status.opponent}。`);
            onChange(d);
          }}
        />
      )}
    </div>
  );
}

function EventCover({ e, onChange }: { e: StaffEventDetail; onChange: (d: StaffEventDetail) => void }) {
  const upload = useAction((file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('只接受 PNG、JPG 或 WebP 圖片');
    if (file.size > 2 * 1024 * 1024) throw new Error('圖片不可超過 2MB');
    const body = new FormData();
    body.append('cover', file);
    return api<StaffEventDetail>(`/staff/events/${e.id}/cover`, { method: 'POST', body });
  });
  const remove = useAction(() => api<StaffEventDetail>(`/staff/events/${e.id}/cover`, { method: 'DELETE' }));

  return (
    <section className="section" aria-labelledby="event-cover">
      <h2 id="event-cover" className="section-title">
        頂端圖片
      </h2>
      <div className="stack">
        <p className="field-hint">顯示在這場賽事頁的最上方。PNG、JPG 或 WebP，2MB 以內。</p>
        {e.coverUrl ? <img className={styles.poster} src={e.coverUrl} alt={`${e.name}的頂端圖片`} /> : <p className="muted">還沒有頂端圖片。</p>}
        <div className="cluster">
          <label className="btn btn-outline btn-small">
            {upload.pending ? '上傳中' : e.coverUrl ? '更換圖片' : '上傳圖片'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="visually-hidden"
              disabled={upload.pending}
              onChange={async (ev) => {
                const file = ev.target.files?.[0];
                ev.target.value = '';
                if (!file) return;
                const next = await upload.run(file);
                if (next) onChange(next);
              }}
            />
          </label>
          {e.coverUrl && (
            <button
              type="button"
              className="btn btn-outline btn-small"
              disabled={remove.pending}
              onClick={async () => {
                const next = await remove.run();
                if (next) onChange(next);
              }}
            >
              移除圖片
            </button>
          )}
        </div>
        {(upload.error || remove.error) && <ErrorNote message={upload.error ?? remove.error ?? ''} />}
      </div>
    </section>
  );
}

function EventPhotos({ e, canEdit, onChange }: { e: StaffEventDetail; canEdit: boolean; onChange: (d: StaffEventDetail) => void }) {
  const [pendingRemove, setPendingRemove] = useState<number | null>(null);
  const upload = useAction((files: File[]) => {
    if (files.length === 0) throw new Error('請選擇圖片');
    if (files.some((file) => !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) {
      throw new Error('只接受 PNG、JPG 或 WebP 圖片');
    }
    if (files.some((file) => file.size > 2 * 1024 * 1024)) throw new Error('圖片不可超過 2MB');
    if (e.photos.length + files.length > MAX_EVENT_PHOTOS) throw new Error(`這場最多 ${MAX_EVENT_PHOTOS} 張活動圖`);
    const body = new FormData();
    for (const file of files) body.append('photos', file);
    return api<StaffEventDetail>(`/staff/events/${e.id}/photos`, { method: 'POST', body });
  });
  const remove = useAction((photoId: number) => del<StaffEventDetail>(`/staff/events/${e.id}/photos/${photoId}`));
  const full = e.photos.length >= MAX_EVENT_PHOTOS;

  return (
    <section className="section" aria-labelledby="event-photos">
      <h2 id="event-photos" className="section-title">
        活動圖
      </h2>
      <div className="stack">
        {canEdit && <p className="field-hint">PNG、JPG 或 WebP，每張 2MB 以內，最多 {MAX_EVENT_PHOTOS} 張。會顯示在這場賽事的頁面上。</p>}
        {e.photos.length === 0 ? (
          <p className="muted">還沒有活動圖。</p>
        ) : (
          <ul className={styles.photoGrid}>
            {e.photos.map((photo, i) => (
              <li key={photo.id}>
                <img src={photo.url} alt={`${e.name}活動圖 ${i + 1}`} />
                {canEdit &&
                  (pendingRemove === photo.id ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-outline btn-small"
                        disabled={remove.pending}
                        onClick={async () => {
                          const next = await remove.run(photo.id);
                          if (next) {
                            onChange(next);
                            setPendingRemove(null);
                          }
                        }}
                      >
                        確定移除
                      </button>
                      <button type="button" className="btn btn-outline btn-small" onClick={() => setPendingRemove(null)}>
                        取消
                      </button>
                    </>
                  ) : (
                    <button type="button" className="btn btn-outline btn-small" onClick={() => setPendingRemove(photo.id)}>
                      移除
                    </button>
                  ))}
              </li>
            ))}
          </ul>
        )}
        {canEdit && !full && (
          <label className="btn btn-outline btn-small">
            {upload.pending ? '上傳中' : '上傳活動圖'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              className="visually-hidden"
              disabled={upload.pending}
              onChange={async (ev) => {
                const files = [...(ev.target.files ?? [])];
                ev.target.value = '';
                if (files.length === 0) return;
                const next = await upload.run(files);
                if (next) onChange(next);
              }}
            />
          </label>
        )}
        {canEdit && full && <p className="muted">已有 {MAX_EVENT_PHOTOS} 張，移除一張後才能再上傳。</p>}
        {(upload.error || remove.error) && <ErrorNote message={upload.error ?? remove.error ?? ''} />}
      </div>
    </section>
  );
}

export function ManageEvent() {
  const { id } = useParams();
  const { me, can, canCheckIn } = useStaff();
  const features = useStaffFeatures();
  const [showCancelled, setShowCancelled] = useState(false);
  // 名單即時更新：別台裝置報到、報名、取消都會馬上反映；輪詢只是推播斷線時的保底
  const res = useResource<StaffEventDetail>(`/staff/events/${id}`, { pollMs: 10000 });
  useLiveReload(res.reload);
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

  const cancelledToggle = (
    <label className="check">
      <input type="checkbox" checked={showCancelled} onChange={(ev) => setShowCancelled(ev.target.checked)} />
      顯示已取消與未到
    </label>
  );
  const entryTable =
    sorted.length === 0 ? (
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
    );

  return (
    <div className="page-wide">
      <p className="muted">
        <Link to="/admin">賽事</Link>
      </p>
      <h1 className="page-title">{e.name}</h1>
      <p className="cluster">
        <StatusMark state={e.state} />
        <span>
          {formatDay(e.startsAt)} {formatTime(e.startsAt)}
        </span>
        <span>
          {GAME_LABELS[e.game]}　{e.game === 'beyblade' && `${FORMAT_LABELS[e.format]}　先得 ${e.formatOptions.pointsToWin} 分　`}{(e.game === 'coin' || e.game === 'pokemon_dice') && `${FORMAT_LABELS[e.format]}（只記勝負）　`}{e.format === 'heats' && `${FORMAT_LABELS.heats}　每組 ${e.formatOptions.heatSize ?? DEFAULT_HEAT_SIZE} 人．前 ${e.formatOptions.heatAdvance ?? DEFAULT_HEAT_ADVANCE} 名晉級　`}{formatFee(e.entryFee)}
          {e.formatOptions.maxEntries > 1 && `　買命：每${isTeamFormat(e.format) ? '隊' : '人'}最多 ${e.formatOptions.maxEntries} 次`}
          {isTeamFormat(e.format) && `　每隊 ${e.formatOptions.teamSize ?? DEFAULT_TEAM_SIZE} 人`}
        </span>
      </p>
      <div className="cluster" style={{ marginTop: 'var(--space-3)' }}>
        {canCheckIn && (e.state === 'registration' || e.state === 'check_in') && (
          <Link className="btn" to={`/admin/events/${e.id}/scan`}>
            掃碼報到
          </Link>
        )}
        {staff && (
          <Link className="btn btn-outline" to={`/admin/events/${e.id}/edit`}>
            {e.state === 'finished' || e.state === 'cancelled' ? '查看設定' : '編輯賽事'}
          </Link>
        )}
        {e.state !== 'draft' && (
          <Link className="btn btn-outline" to={`/events/${e.id}`}>
            看選手端頁面
          </Link>
        )}
        {staff && e.state !== 'draft' && e.state !== 'cancelled' && (
          <button type="button" className="btn btn-outline" disabled={exportRoster.pending} onClick={() => exportRoster.run()}>
            {exportRoster.pending ? '匯出中…' : '匯出參賽名單'}
          </button>
        )}
      </div>
      {exportRoster.error && <ErrorNote message={exportRoster.error} />}

      {/* 桌面：每天用的報到、賽程、名單在左；偶爾才改的圖片放右側欄。手機依序排在名單後面 */}
      <div className={styles.manageLayout}>
        <div className={styles.manageMain}>
          <Counts e={e} />
          {can('referee') && <StateActions e={e} onChange={res.setData} />}

          {(e.state === 'running' || e.state === 'finished') && <LiveBoard e={e} onFinished={res.setData} />}

          {isTeamFormat(e.format) && e.state !== 'cancelled' && <Squads e={e} onChange={res.setData} />}

          {isOwnerAccount(me) && e.format === 'single_elimination' && e.state !== 'cancelled' && e.state !== 'finished' && <FinalPair e={e} />}

          {can('admin') && features.betting && <EventBetting e={e} />}

          {can('referee') && ['draft', 'registration', 'check_in'].includes(e.state) && (
            <section className="section">
              <h2 className="section-title">代為報名</h2>
              <AddPlayer e={e} onChange={res.setData} />
            </section>
          )}

          {e.state === 'finished' ? (
            // 賽事結束後名單和賽程結果一樣預設收折
            <details className="section">
              <summary className="section-title">報名名單</summary>
              <div className="stack">
                {cancelledToggle}
                {entryTable}
              </div>
            </details>
          ) : (
            <section className="section">
              <div className="cluster">
                <h2 className="section-title">報名名單</h2>
                {cancelledToggle}
              </div>
              {entryTable}
            </section>
          )}

          {can('referee') && ['registration', 'check_in', 'running', 'finished'].includes(e.state) && <EventDraw e={e} />}
        </div>
        {(staff || e.photos.length > 0) && (
          <aside className={styles.manageAside}>
            {staff && <EventCover e={e} onChange={res.setData} />}
            <EventPhotos e={e} canEdit={staff} onChange={res.setData} />
          </aside>
        )}
      </div>
    </div>
  );
}
