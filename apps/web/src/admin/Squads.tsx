import { DEFAULT_TEAM_SIZE, type EventSquad, type StaffEventDetail } from '@funplanet/shared';
import { useState } from 'react';
import { ErrorNote } from '../components/marks';
import { del, patch, post, put } from '../lib/api';
import { useAction } from '../lib/hooks';
import { useStaff } from './staff';
import styles from './admin.module.css';

type Change = (d: StaffEventDetail) => void;

function SquadCard({
  e,
  squad,
  size,
  editable,
  checkIn,
  onChange,
}: {
  e: StaffEventDetail;
  squad: EventSquad;
  size: number;
  editable: boolean;
  /** 報名與報到期間可以整隊報到 */
  checkIn: boolean;
  onChange: Change;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(squad.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const act = useAction((send: () => Promise<StaffEventDetail>) => send());
  const run = async (send: () => Promise<StaffEventDetail>) => {
    const d = await act.run(send);
    if (d) {
      onChange(d);
      setRenaming(false);
      setConfirmDelete(false);
    }
  };
  const count = squad.members.length;
  const checkedIn = new Set(e.entries.filter((x) => x.checkedInAt !== null).map((x) => x.id));
  const arrived = squad.members.filter((m) => checkedIn.has(m.entryId)).length;
  const lineage = squad.originSquadId ?? squad.id;
  const times = e.squads.filter((s) => (s.originSquadId ?? s.id) === lineage).length;
  const canRebuy = editable && squad.originSquadId === null && count === size && times < e.formatOptions.maxEntries;

  return (
    <li className={styles.squadCard}>
      <div className={styles.squadHead}>
        {renaming ? (
          <form
            className="cluster"
            onSubmit={(ev) => {
              ev.preventDefault();
              void run(() => patch(`/staff/events/${e.id}/squads/${squad.id}`, { name }));
            }}
          >
            <input className="input" value={name} maxLength={30} required aria-label="隊名" onChange={(ev) => setName(ev.target.value)} />
            <button type="submit" className="btn btn-small" disabled={act.pending}>
              儲存
            </button>
            <button type="button" className="btn btn-outline btn-small" onClick={() => setRenaming(false)}>
              取消
            </button>
          </form>
        ) : (
          <strong>{squad.name}</strong>
        )}
        <span className={count === size ? 'muted num' : `${styles.squadShort} num`}>
          {count}/{size} 人
        </span>
      </div>
      {squad.joinCode && editable && (
        <span className="muted">
          加入代碼 <strong className={styles.squadCode}>{squad.joinCode}</strong>
        </span>
      )}
      {count === 0 ? (
        <p className="muted">還沒有隊員。</p>
      ) : (
        <ol className={styles.squadMembers}>
          {squad.members.map((m) => (
            <li key={m.entryId}>
              <span>
                {m.name}
                {m.entryId === squad.captainEntryId && <span className="muted">　隊長</span>}
                <span className="muted">　{checkedIn.has(m.entryId) ? '已報到' : '未報到'}</span>
              </span>
              {editable && (
                <button
                  type="button"
                  className="btn btn-outline btn-small"
                  disabled={act.pending}
                  onClick={() => run(() => put(`/staff/events/${e.id}/entries/${m.entryId}/squad`, { squadId: null }))}
                >
                  移出
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      {checkIn && count > 0 && (
        <div className="cluster">
          {arrived < count ? (
            <button type="button" className="btn btn-small" disabled={act.pending} onClick={() => run(() => post(`/staff/events/${e.id}/squads/${squad.id}/check-in`))}>
              整隊報到（{arrived}/{count} 已報到）
            </button>
          ) : (
            <>
              <span className="muted">全隊已報到</span>
              <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => run(() => post(`/staff/events/${e.id}/squads/${squad.id}/undo-check-in`))}>
                取消整隊報到
              </button>
            </>
          )}
        </div>
      )}
      {canRebuy && (
        <div className="cluster">
          <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => run(() => post(`/staff/events/${e.id}/squads/${squad.id}/rebuy`))}>
            整隊再報名（買命 {times}/{e.formatOptions.maxEntries}）
          </button>
        </div>
      )}
      {editable && !renaming && (
        <div className="cluster">
          <button type="button" className="btn btn-outline btn-small" onClick={() => setRenaming(true)}>
            改名
          </button>
          {confirmDelete ? (
            <>
              <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => run(() => del(`/staff/events/${e.id}/squads/${squad.id}`))}>
                確定刪除
              </button>
              <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirmDelete(false)}>
                保留
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirmDelete(true)}>
              刪除隊伍
            </button>
          )}
        </div>
      )}
      {act.error && <ErrorNote message={act.error} />}
    </li>
  );
}

function Unassigned({ e, size, onChange }: { e: StaffEventDetail; size: number; onChange: Change }) {
  const act = useAction((entryId: number, squadId: number) => put<StaffEventDetail>(`/staff/events/${e.id}/entries/${entryId}/squad`, { squadId }));
  const waiting = e.entries.filter((x) => x.squadId === null && (x.status === 'confirmed' || x.status === 'waitlisted'));
  const open = e.squads.filter((s) => s.members.length < size);
  if (waiting.length === 0) return <p className="muted">所有報名的選手都已分隊。</p>;

  return (
    <div className="stack">
      <h3 className={styles.squadSubtitle}>未分隊（{waiting.length} 人）</h3>
      <ul className={styles.squadMembers}>
        {waiting.map((x) => (
          <li key={x.id}>
            <span>
              {x.name}
              <span className="muted">　{x.status === 'waitlisted' ? '候補' : x.checkedInAt ? '已報到' : '未報到'}</span>
            </span>
            {open.length > 0 && (
              <select
                className="select"
                aria-label={`把 ${x.name} 加入隊伍`}
                value=""
                disabled={act.pending}
                onChange={async (ev) => {
                  const d = await act.run(x.id, Number(ev.target.value));
                  if (d) onChange(d);
                }}
              >
                <option value="" disabled>
                  加入隊伍…
                </option>
                {open.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}（{s.members.length}/{size}）
                  </option>
                ))}
              </select>
            )}
          </li>
        ))}
      </ul>
      {act.error && <ErrorNote message={act.error} />}
    </div>
  );
}

/** 團體賽現場組隊：開賽前建立隊伍、分配隊員；開賽後只顯示 */
export function Squads({ e, onChange }: { e: StaffEventDetail; onChange: Change }) {
  const { can, canCheckIn } = useStaff();
  const [name, setName] = useState('');
  const create = useAction((teamName: string) => post<StaffEventDetail>(`/staff/events/${e.id}/squads`, { name: teamName }));
  const size = e.formatOptions.teamSize ?? DEFAULT_TEAM_SIZE;
  const editable = can('referee') && ['draft', 'registration', 'check_in'].includes(e.state);
  const checkIn = canCheckIn && ['registration', 'check_in'].includes(e.state);

  return (
    <section className="section">
      <h2 className="section-title">隊伍</h2>
      <p className="field-hint">
        每隊 {size} 人。選手報名後可以在賽事頁自己建隊、用代碼加入；這裡也可以現場建隊與調整。開賽時每位上場的選手都要分隊，每隊都要剛好 {size} 位已報到的隊員；隊伍到齊時可以按「整隊報到」一次完成。
      </p>
      {editable && (
        <form
          className={styles.toolbar}
          onSubmit={async (ev) => {
            ev.preventDefault();
            const d = await create.run(name);
            if (d) {
              onChange(d);
              setName('');
            }
          }}
        >
          <label className={`field ${styles.search}`}>
            <span className="field-label">隊名</span>
            <input className="input" value={name} maxLength={30} required onChange={(ev) => setName(ev.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={create.pending}>
            建立隊伍
          </button>
        </form>
      )}
      {create.error && <ErrorNote message={create.error} />}
      {e.squads.length === 0 ? (
        <p className="muted">還沒有隊伍。</p>
      ) : (
        <ul className={styles.squadGrid}>
          {e.squads.map((squad) => (
            <SquadCard key={`${squad.id}:${squad.name}`} e={e} squad={squad} size={size} editable={editable} checkIn={checkIn} onChange={onChange} />
          ))}
        </ul>
      )}
      {editable && <Unassigned e={e} size={size} onChange={onChange} />}
    </section>
  );
}
