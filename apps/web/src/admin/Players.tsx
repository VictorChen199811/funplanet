import { useState } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { patch } from '../lib/api';
import { formatDate } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { useStaff } from './staff';
import type { StaffTeam } from './Teams';
import styles from './admin.module.css';

interface StaffPlayer {
  id: number;
  memberNo: string;
  displayName: string;
  email: string | null;
  teamId: number | null;
  teamName: string | null;
  profileComplete: boolean;
  createdAt: string;
}

function PlayerRow({ p, teams, canAdjust, onSaved }: { p: StaffPlayer; teams: StaffTeam[]; canAdjust: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(p.displayName);
  const [teamId, setTeamId] = useState<number | null>(p.teamId);
  const save = useAction(async () => {
    await patch(`/staff/players/${p.id}`, { displayName: name, teamId });
    return true;
  });
  const captain = useAction(async () => {
    await patch(`/staff/teams/${p.teamId}`, { captainUserId: p.id });
    return true;
  });
  const team = teams.find((t) => t.id === p.teamId);
  const isCaptain = team?.captainUserId === p.id;

  return (
    <tr>
      <td className="num" data-label="編號">
        {p.memberNo}
      </td>
      <td data-label="選手">
        {editing ? (
          <input className="input" value={name} maxLength={24} aria-label="選手名稱" onChange={(e) => setName(e.target.value)} />
        ) : (
          <>
            <strong>{p.displayName}</strong>
            {!p.profileComplete && <span className="muted">　未填資料</span>}
            {p.email && (
              <>
                <br />
                <span className="muted">{p.email}</span>
              </>
            )}
          </>
        )}
      </td>
      <td data-label="戰隊">
        {editing ? (
          <select className="select" value={teamId ?? ''} aria-label="戰隊" onChange={(e) => setTeamId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">無戰隊</option>
            {teams
              .filter((t) => t.active || t.id === p.teamId)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </select>
        ) : (
          <>
            {p.teamName ?? <span className="muted">—</span>}
            {isCaptain && <span className="muted">　隊長</span>}
          </>
        )}
      </td>
      <td className="num muted" data-label="加入">
        {formatDate(p.createdAt)}
      </td>
      <td>
        <div className={styles.rowActions}>
          {editing ? (
            <>
              <button
                type="button"
                className="btn btn-small"
                disabled={save.pending || !name.trim()}
                onClick={async () => {
                  if (await save.run()) {
                    setEditing(false);
                    onSaved();
                  }
                }}
              >
                儲存
              </button>
              <button type="button" className="btn-link" onClick={() => setEditing(false)}>
                不儲存
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn-link" onClick={() => setEditing(true)}>
                編輯
              </button>
              {canAdjust && (
                <Link to={`/admin/points?player=${p.id}`} className="btn-link">
                  積分
                </Link>
              )}
              {p.teamId && !isCaptain && (
                <button
                  type="button"
                  className="btn-link"
                  disabled={captain.pending}
                  onClick={async () => {
                    if (await captain.run()) onSaved();
                  }}
                >
                  設為隊長
                </button>
              )}
            </>
          )}
        </div>
        {(save.error || captain.error) && <p className="field-hint">{save.error ?? captain.error}</p>}
      </td>
    </tr>
  );
}

export function Players() {
  const { can } = useStaff();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const players = useResource<StaffPlayer[]>(`/staff/players?q=${encodeURIComponent(query)}`);
  const teams = useResource<StaffTeam[]>('/staff/teams');

  return (
    <div className="page-wide">
      <h1 className="page-title">選手</h1>
      <p className="page-lede">選手用 Google 登入後就會出現在這裡。可以更正名稱、分配戰隊與指定隊長。選手自己選過戰隊後就不能再改，換隊在這裡處理；還沒結算的賽事會一起改到新戰隊。</p>
      <form
        className={styles.toolbar}
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim());
        }}
      >
        <label className="field">
          <span className="field-label">搜尋</span>
          <input className="input" value={q} placeholder="名稱、選手編號或 Email" onChange={(e) => setQ(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-outline">
          搜尋
        </button>
      </form>
      {players.loading && !players.data && <Loading />}
      {players.error && <ErrorNote message={players.error} onRetry={players.reload} />}
      {players.data && players.data.length === 0 && <p className="muted">找不到符合的選手。</p>}
      {players.data && players.data.length > 0 && (
        <div className="table-scroll table-stack">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">編號</th>
                <th scope="col">選手</th>
                <th scope="col">戰隊</th>
                <th scope="col">加入</th>
                <th scope="col">
                  <span className="visually-hidden">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {players.data.map((p) => (
                <PlayerRow
                  key={`${p.id}-${p.teamId}-${p.displayName}`}
                  p={p}
                  teams={teams.data ?? []}
                  canAdjust={can('admin')}
                  onSaved={() => {
                    void players.reload();
                    void teams.reload();
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {players.data?.length === 40 && <p className="field-hint">只顯示最新 40 位，請用搜尋縮小範圍。</p>}
    </div>
  );
}
