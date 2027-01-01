import { type Game, type Season } from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { FormDialog } from '../components/FormDialog';
import { GameTabs } from '../components/GameTabs';
import { ErrorNote, Loading } from '../components/marks';
import { patch, post } from '../lib/api';
import { useApp } from '../lib/app';
import { formatDate, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './admin.module.css';
import { TeamScoringLimit, TEAM_SCORING_HINT } from './TeamScoringLimit';

/** 這裡只列最近幾筆，完整紀錄在稽核報表 */
const RECENT_AUDIT = 5;

interface StaffPlayer {
  id: number;
  memberNo: string;
  displayName: string;
  teamName: string | null;
}

interface Ledger {
  user: { id: number; memberNo: string; displayName: string; teamId: number | null; teamName: string | null };
  eventPoints: number;
  adjusted: number;
  total: number;
  events: { eventId: number; eventName: string; date: string; rank: number | null; points: number; teamId: number | null; clawed: boolean }[];
  adjustments: { id: number; delta: number; reason: string; teamName: string | null; staffName: string; createdAt: string }[];
}

interface AuditRow {
  id: number;
  scope: 'person' | 'team' | 'person-and-team';
  teamName: string | null;
  summary: string;
  staffName: string;
  createdAt: string;
}

interface AuditPage {
  items: AuditRow[];
  total: number;
  page: number;
  pageSize: number;
}

function scopeLabel(row: AuditRow) {
  if (row.scope === 'team') return '戰隊';
  if (row.scope === 'person-and-team') return row.teamName ? `個人，同步計入${row.teamName}` : '個人，同步計入戰隊';
  return '個人';
}

function signed(n: number) {
  return n > 0 ? `+${n}` : String(n);
}

interface StaffTeamOption {
  id: number;
  name: string;
  active: boolean;
}

interface TeamLedger {
  team: { id: number; name: string };
  memberPoints: number;
  adjusted: number;
  total: number;
  adjustments: { id: number; delta: number; reason: string; staffName: string; createdAt: string }[];
}

function TeamPoints({ season, game, onAdjusted, onSaved }: {
  season: Season;
  game: Game;
  onAdjusted: () => void;
  onSaved: (updated: Season) => void;
}) {
  const { reloadConfig } = useApp();
  const seasonId = season.id;
  const [limit, setLimit] = useState(season.teamScoringLimit?.toString() ?? '');
  const [limitSaved, setLimitSaved] = useState(false);
  const nextLimit = limit === '' ? null : Number(limit);
  const teams = useResource<StaffTeamOption[]>('/staff/teams');
  const [teamId, setTeamId] = useState<number | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const ledger = useResource<TeamLedger>(seasonId && teamId ? `/staff/seasons/${seasonId}/teams/${teamId}/points?game=${game}` : null);
  const saveLimit = useAction(async () => {
    const updated = await patch<Season>(`/staff/seasons/${seasonId}`, { teamScoringLimit: nextLimit });
    onSaved(updated);
    setDone(null);
    setLimitSaved(true);
    await Promise.all([ledger.reload(), reloadConfig()]);
  });
  const save = useAction(async () => {
    if (!teamId) return;
    const next = await post<TeamLedger>(`/staff/seasons/${seasonId}/team-points`, { teamId, delta: Number(delta), reason, game });
    ledger.setData(next);
    setReason('');
    onAdjusted();
    return next;
  });
  const options = (teams.data ?? []).filter((t) => t.active || t.id === teamId);

  return (
    <section className="section" aria-label="戰隊積分">
      <h2 className="section-title">戰隊積分</h2>
      <p className="field-hint">{TEAM_SCORING_HINT}</p>
      <form
        className={styles.toolbar}
        onSubmit={(e) => {
          e.preventDefault();
          void saveLimit.run();
        }}
      >
        <TeamScoringLimit
          value={limit}
          disabled={saveLimit.pending}
          onChange={(value) => {
            setLimit(value);
            setLimitSaved(false);
            saveLimit.setError(null);
          }}
        />
        <button type="submit" className="btn" disabled={saveLimit.pending || nextLimit === season.teamScoringLimit}>
          {saveLimit.pending ? '儲存中' : '儲存計分人數'}
        </button>
      </form>
      {saveLimit.error && <ErrorNote message={saveLimit.error} />}
      {limitSaved && (
        <p className="notice" role="status">
          {season.teamScoringLimit === null ? '已改為全員計分。' : `已儲存，每隊只計前 ${season.teamScoringLimit} 人。`}
        </p>
      )}
      <p>戰隊手動加減分會另外計入，不影響選手的個人積分。</p>
      <label className="field" style={{ maxWidth: '16rem' }}>
        <span className="field-label">戰隊</span>
        <select
          className="select"
          value={teamId ?? ''}
          onChange={(e) => {
            setTeamId(e.target.value ? Number(e.target.value) : null);
            setAdjusting(false);
            setDone(null);
            setDelta('');
            setReason('');
          }}
        >
          <option value="">選擇戰隊</option>
          {options.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
              {t.active ? '' : '（已停用）'}
            </option>
          ))}
        </select>
      </label>
      {teamId && (
        <div className="cluster" style={{ marginTop: 'var(--space-4)' }}>
          <button type="button" className="btn btn-outline" aria-haspopup="dialog" disabled={!ledger.data} onClick={() => setAdjusting(true)}>
            調整積分
          </button>
        </div>
      )}
      {ledger.loading && !ledger.data && <Loading label="正在載入戰隊積分" />}
      {ledger.error && <ErrorNote message={ledger.error} onRetry={ledger.reload} />}
      {done && !adjusting && (
        <p className="notice" role="status">
          {done}
        </p>
      )}
      <FormDialog open={adjusting && ledger.data !== undefined} title={ledger.data ? `調整 ${ledger.data.team.name} 的積分` : '調整戰隊積分'} onClose={() => setAdjusting(false)}>
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const amount = Number(delta);
            const next = await save.run();
            if (next) {
              setDone(`${next.team.name} 已${amount > 0 ? '加' : '扣'} ${Math.abs(amount)} 分，目前 ${next.total} 分。`);
              setDelta('');
              setReason('');
              setAdjusting(false);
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
              <input className="input" value={reason} maxLength={200} required onChange={(e) => setReason(e.target.value)} />
            </label>
          </div>
          <p className="field-hint">正數加分，負數扣分。不能扣到 0 以下，每一次都會留下紀錄。不會改到選手的個人積分。</p>
          <button type="submit" className="btn" disabled={save.pending || !Number.isInteger(Number(delta)) || Number(delta) === 0 || !reason.trim()}>
            {Number(delta) < 0 ? '扣回積分' : '寫入調整'}
          </button>
          {save.error && <ErrorNote message={save.error} />}
        </form>
      </FormDialog>
      {ledger.data && (
        <>
          <div className={styles.counts}>
            <div className={styles.count}>
              <span className={`${styles.countValue} num`}>{ledger.data.total}</span>
              <span className={styles.countLabel}>目前積分</span>
            </div>
            <div className={styles.count}>
              <span className={`${styles.countValue} num`}>{ledger.data.memberPoints}</span>
              <span className={styles.countLabel}>{season.teamScoringLimit ? `前 ${season.teamScoringLimit} 人得分` : '隊員得分'}</span>
            </div>
            <div className={styles.count}>
              <span className={`${styles.countValue} num`}>{signed(ledger.data.adjusted)}</span>
              <span className={styles.countLabel}>手動調整</span>
            </div>
          </div>
          {ledger.data.adjustments.length > 0 && (
            <div className="table-scroll table-stack" style={{ marginTop: 'var(--space-5)' }}>
              <table className="table">
                <caption className="section-title">這支戰隊的調整</caption>
                <thead>
                  <tr>
                    <th scope="col">時間</th>
                    <th scope="col">分數</th>
                    <th scope="col">原因</th>
                    <th scope="col">操作者</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.data.adjustments.map((r) => (
                    <tr key={r.id}>
                      <td className="num" data-label="時間">
                        {formatDate(r.createdAt)} {formatTime(r.createdAt)}
                      </td>
                      <td className="num" data-label="分數">
                        {signed(r.delta)}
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
    </section>
  );
}

export function SeasonPoints() {
  const { config } = useApp();
  const seasons = useResource<Season[]>('/staff/seasons');
  const [params, setParams] = useSearchParams();
  const [seasonId, setSeasonId] = useState(config.currentSeasonId);
  const season = seasons.data?.find((s) => s.id === seasonId);
  const linkedName = params.get('name') ?? '';
  const [q, setQ] = useState(linkedName);
  const [query, setQuery] = useState('');
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [applyToTeam, setApplyToTeam] = useState(true);
  const [done, setDone] = useState<string | null>(null);
  const [clawEvent, setClawEvent] = useState<number | null>(null);
  const [game, setGame] = useState<Game>('beyblade');
  const deltaRef = useRef<HTMLInputElement>(null);
  const openedFor = useRef<number | null>(null);

  const playerId = Number(params.get('player')) || null;
  const players = useResource<StaffPlayer[]>(query ? `/staff/players?q=${encodeURIComponent(query)}` : null);
  const ledger = useResource<Ledger>(seasonId && playerId ? `/staff/seasons/${seasonId}/points/${playerId}?game=${game}` : null);
  const audit = useResource<AuditPage>(seasonId ? `/staff/seasons/${seasonId}/audit-logs?pageSize=${RECENT_AUDIT}` : null);

  useEffect(() => {
    if (!seasonId && seasons.data?.[0]) setSeasonId(seasons.data[0].id);
  }, [seasonId, seasons.data]);

  const refreshAudit = () => void audit.reload();

  const save = useAction(async () => {
    if (!seasonId || !playerId) return;
    const next = await post<Ledger>(`/staff/seasons/${seasonId}/points`, {
      userId: playerId,
      delta: Number(delta),
      reason,
      applyToTeam,
      game,
    });
    ledger.setData(next);
    setReason('');
    setClawEvent(null);
    refreshAudit();
    return next;
  });

  const noted = (amount: number, next: Ledger) => {
    setDone(`${next.user.displayName} 已${amount > 0 ? '加' : '扣'} ${Math.abs(amount)} 分，目前 ${next.total} 分。`);
    setDelta('');
  };

  const claw = useAction(async (event: Ledger['events'][number]) => {
    if (!seasonId || !playerId) return;
    const next = await post<Ledger>(`/staff/seasons/${seasonId}/points`, {
      userId: playerId,
      delta: -event.points,
      reason: `扣回「${event.eventName}」積分`,
      applyToTeam: event.teamId !== null,
      eventId: event.eventId,
      game,
    });
    ledger.setData(next);
    setClawEvent(null);
    refreshAudit();
    noted(-event.points, next);
    return next;
  });

  const dismissPlayer = () => {
    openedFor.current = null;
    setClawEvent(null);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('player');
        next.delete('name');
        return next;
      },
      { replace: true },
    );
  };

  const pick = (player: StaffPlayer) => {
    setParams({ player: String(player.id), name: player.displayName });
    setQuery('');
    setQ(player.displayName);
    setDelta('');
    setReason('');
    setClawEvent(null);
  };

  const ledgerForPlayer = playerId && ledger.data?.user.id === playerId ? ledger.data : null;
  const selected = ledgerForPlayer?.user ?? null;

  useEffect(() => {
    if (!selected || openedFor.current === selected.id) return;
    openedFor.current = selected.id;
    setQ(selected.displayName);
    setDone(null);
    setDelta('');
    setReason('');
    setApplyToTeam(Boolean(selected.teamId));
    setClawEvent(null);
    const frame = requestAnimationFrame(() => deltaRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [selected]);

  return (
    <div className="page-wide">
      <h1 className="page-title">賽季積分</h1>
      <p className="page-lede">賽事結束會依人數檔自動給分。個人積分可以補發、扣回或更正；戰隊積分可以另外加減，不會改到選手自己的分數。</p>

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

      <GameTabs value={game} onChange={(next) => { setGame(next); setClawEvent(null); setDone(null); }} label="積分所屬遊戲" />

      <form
        className={styles.toolbar}
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim());
        }}
      >
        <label className="field">
          <span className="field-label">找選手</span>
          <input className="input" value={q} placeholder="名稱、選手編號或 Email" onChange={(e) => setQ(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-outline">
          搜尋
        </button>
      </form>
      {query && players.data && players.data.length === 0 && <p className="muted">找不到符合的選手。</p>}
      {query && players.data && players.data.length > 0 && (
        <ul>
          {players.data.map((p) => (
            <li key={p.id}>
              <button type="button" className="btn-link" aria-haspopup="dialog" onClick={() => pick(p)}>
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

      {done && playerId === null && (
        <p className="notice" role="status">
          {done}
        </p>
      )}

      <FormDialog open={playerId !== null} wide title={selected?.displayName || linkedName || '調整積分'} onClose={dismissPlayer}>
        {ledger.loading && !ledgerForPlayer && <Loading label={linkedName ? `正在載入 ${linkedName} 的積分` : '正在載入積分'} />}
        {ledger.error && !ledger.loading && <ErrorNote message={ledger.error} onRetry={ledger.reload} />}
        {selected && ledgerForPlayer && (
          <>
          <p className="muted">
            <span className="num">{selected.memberNo}</span>
            {selected.teamName ? `　${selected.teamName}` : '　無戰隊'}
          </p>
          <div className={styles.counts}>
            <div className={styles.count}>
              <span className={`${styles.countValue} num`}>{ledgerForPlayer.total}</span>
              <span className={styles.countLabel}>目前積分</span>
            </div>
            <div className={styles.count}>
              <span className={`${styles.countValue} num`}>{ledgerForPlayer.eventPoints}</span>
              <span className={styles.countLabel}>賽事得分</span>
            </div>
            <div className={styles.count}>
              <span className={`${styles.countValue} num`}>{signed(ledgerForPlayer.adjusted)}</span>
              <span className={styles.countLabel}>手動調整</span>
            </div>
          </div>

          <form
            className="form-grid"
            onSubmit={async (e) => {
              e.preventDefault();
              const amount = Number(delta);
              const next = await save.run();
              if (next) {
                noted(amount, next);
                dismissPlayer();
              }
            }}
          >
            <div className="cluster">
              <label className="field">
                <span className="field-label">增減分數</span>
                <input
                  ref={deltaRef}
                  className="input num"
                  inputMode="text"
                  value={delta}
                  required
                  data-autofocus=""
                  placeholder="例如 3 或 -5"
                  onChange={(e) => setDelta(e.target.value)}
                />
              </label>
              <label className="field" style={{ flex: '1 1 16rem' }}>
                <span className="field-label">原因</span>
                <input className="input" value={reason} maxLength={200} required placeholder="例如：64 人賽季軍漏給分" onChange={(e) => setReason(e.target.value)} />
              </label>
            </div>
            <p className="field-hint">正數補發，負數扣回。不能扣到 0 以下，每一次都會留下紀錄。</p>
            <label className="check">
              <input type="checkbox" checked={applyToTeam} disabled={!selected.teamId} onChange={(e) => setApplyToTeam(e.target.checked)} />
              {selected.teamName ? `同步計入 ${selected.teamName}` : '這位選手目前沒有戰隊，只計個人'}
            </label>
            <button type="submit" className="btn" disabled={save.pending || !Number.isInteger(Number(delta)) || Number(delta) === 0 || !reason.trim()}>
              {Number(delta) < 0 ? '扣回積分' : '寫入調整'}
            </button>
            {save.error && <ErrorNote message={save.error} />}
            {done && (
              <p className="notice" role="status">
                {done}
              </p>
            )}
          </form>

          {ledgerForPlayer.events.length > 0 && (
            <div className="table-scroll table-stack">
              <table className="table">
                <caption className="section-title">賽事得分</caption>
                <thead>
                  <tr>
                    <th scope="col">日期</th>
                    <th scope="col">賽事</th>
                    <th scope="col">名次</th>
                    <th scope="col">積分</th>
                    <th scope="col">
                      <span className="visually-hidden">操作</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {ledgerForPlayer.events.map((r, index) => (
                    <tr key={`${r.eventId}-${index}`}>
                      <td className="num" data-label="日期">
                        {formatDate(r.date)}
                      </td>
                      <td data-label="賽事">
                        <Link to={`/admin/events/${r.eventId}`}>{r.eventName}</Link>
                      </td>
                      <td className="num" data-label="名次">
                        {r.rank ?? '—'}
                      </td>
                      <td className="num" data-label="積分">
                        {r.points}
                      </td>
                      <td data-label="操作">
                        {r.points > 0 &&
                          (r.clawed ? (
                            <span className="muted">已扣回</span>
                          ) : clawEvent === r.eventId ? (
                            <span className={styles.rowActions}>
                              <button type="button" className="btn btn-outline btn-small" disabled={claw.pending} onClick={() => void claw.run(r)}>
                                確定扣回 {r.points} 分
                              </button>
                              <button type="button" className="btn btn-outline btn-small" disabled={claw.pending} onClick={() => setClawEvent(null)}>
                                取消
                              </button>
                            </span>
                          ) : (
                            <button type="button" className="btn btn-outline btn-small" onClick={() => setClawEvent(r.eventId)}>
                              扣回
                            </button>
                          ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {claw.error && <ErrorNote message={claw.error} />}

          {ledgerForPlayer.adjustments.length > 0 && (
            <div className="table-scroll table-stack">
              <table className="table">
                <caption className="section-title">這位選手的調整</caption>
                <thead>
                  <tr>
                    <th scope="col">時間</th>
                    <th scope="col">分數</th>
                    <th scope="col">原因</th>
                    <th scope="col">操作者</th>
                  </tr>
                </thead>
                <tbody>
                  {ledgerForPlayer.adjustments.map((r) => (
                    <tr key={r.id}>
                      <td className="num" data-label="時間">
                        {formatDate(r.createdAt)} {formatTime(r.createdAt)}
                      </td>
                      <td className="num" data-label="分數">{signed(r.delta)}</td>
                      <td data-label="原因">
                        {r.reason}
                        {r.teamName && <span className="muted">　{r.teamName}</span>}
                      </td>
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

      {seasons.error && <ErrorNote message={seasons.error} onRetry={seasons.reload} />}
      {season && (
        <TeamPoints
          key={season.id}
          season={season}
          game={game}
          onAdjusted={refreshAudit}
          onSaved={(updated) => seasons.setData((seasons.data ?? []).map((s) => s.id === updated.id ? updated : s))}
        />
      )}

      <section className="section">
        <h2 className="section-title">最近 5 筆稽核紀錄</h2>
        {audit.loading && !audit.data && <Loading />}
        {audit.error && <ErrorNote message={audit.error} onRetry={audit.reload} />}
        {audit.data && audit.data.items.length === 0 && <p className="muted">這個賽季還沒有手動調整。</p>}
        {audit.data && audit.data.items.length > 0 && (
          <ol className={styles.audit}>
            {audit.data.items.map((r) => (
              <li key={r.id}>
                <div>
                  <strong>{scopeLabel(r)}</strong>
                  <span>　{r.summary}</span>
                </div>
                <div className="muted">
                  {r.staffName}　{formatDate(r.createdAt)} {formatTime(r.createdAt)}
                </div>
              </li>
            ))}
          </ol>
        )}
        {audit.data && audit.data.total > 0 && (
          <p className={styles.auditMore}>
            {audit.data.total > RECENT_AUDIT ? `顯示最近 ${RECENT_AUDIT} 筆，共 ${audit.data.total.toLocaleString('zh-TW')} 筆。` : ''}
            <Link to={`/admin/audit?category=season-points${seasonId ? `&seasonId=${seasonId}` : ''}`}>在稽核報表查看全部</Link>
          </p>
        )}
      </section>
    </div>
  );
}
