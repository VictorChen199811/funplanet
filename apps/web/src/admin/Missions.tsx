import { MISSION_KIND_LABELS, MISSION_KINDS, type MissionKind, type StaffMission } from '@funplanet/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { api, patch, post } from '../lib/api';
import { formatDate, formatDateTime, fromLocalInput, toLocalInput } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './rewards.module.css';

interface Draft {
  kind: MissionKind;
  title: string;
  description: string;
  points: string;
  limit: string;
  startsAt: string;
  endsAt: string;
  active: boolean;
}

const EMPTY: Draft = { kind: 'qr_scan', title: '', description: '', points: '5', limit: '', startsAt: '', endsAt: '', active: true };

function toDraft(m: StaffMission): Draft {
  const limit = 'weeklyCap' in m.config ? m.config.weeklyCap : 'totalLimit' in m.config ? m.config.totalLimit : null;
  return {
    kind: m.kind,
    title: m.title,
    description: m.description,
    points: String(m.points),
    limit: limit ? String(limit) : '',
    startsAt: toLocalInput(m.startsAt),
    endsAt: toLocalInput(m.endsAt),
    active: m.active,
  };
}

function payload(d: Draft) {
  const limit = d.limit.trim() ? Number(d.limit) : null;
  return {
    title: d.title,
    description: d.description,
    points: Number(d.points),
    config: d.kind === 'event_participation' ? { weeklyCap: limit } : { totalLimit: limit },
    startsAt: fromLocalInput(d.startsAt),
    endsAt: fromLocalInput(d.endsAt),
    active: d.active,
  };
}

function rule(m: StaffMission): string {
  if ('weeklyCap' in m.config) return m.config.weeklyCap ? `每場 +${m.points}，每週上限 ${m.config.weeklyCap}` : `每場 +${m.points}，不限週上限`;
  if ('totalLimit' in m.config) return m.config.totalLimit ? `每人一次 +${m.points}，限 ${m.config.totalLimit} 人` : `每人一次 +${m.points}`;
  return `+${m.points}`;
}

function period(m: StaffMission): string {
  if (!m.startsAt && !m.endsAt) return '不限';
  return `${m.startsAt ? formatDate(m.startsAt) : '即日'} – ${m.endsAt ? formatDate(m.endsAt) : '不限'}`;
}

function MissionForm({ editing, onSaved, onCancel }: { editing: StaffMission | null; onSaved: (m: StaffMission) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<Draft>(editing ? toDraft(editing) : EMPTY);
  const [file, setFile] = useState<File | null>(null);
  const save = useAction(async () => {
    const saved = editing
      ? await patch<StaffMission>(`/staff/missions/${editing.id}`, payload(draft))
      : await post<StaffMission>('/staff/missions', { kind: draft.kind, ...payload(draft) });
    if (!file) return saved;
    const body = new FormData();
    body.append('image', file);
    return api<StaffMission>(`/staff/missions/${saved.id}/image`, { method: 'POST', body });
  });
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const m = await save.run();
    if (m) onSaved(m);
  };
  const isEvent = draft.kind === 'event_participation';

  return (
    <form className={styles.panel} onSubmit={submit}>
      <h2 className="section-title">{editing ? `編輯「${editing.title}」` : '新增任務'}</h2>
      <div className="form-grid">
        <label className="field">
          <span className="field-label">任務類型</span>
          {editing ? (
            <span className={styles.fixed}>{MISSION_KIND_LABELS[draft.kind]}</span>
          ) : (
            <select className="select" value={draft.kind} onChange={(e) => set({ kind: e.target.value as MissionKind, limit: '' })}>
              {MISSION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {MISSION_KIND_LABELS[k]}
                </option>
              ))}
            </select>
          )}
          <span className="field-hint">{isEvent ? '賽事完賽結算時，自動發給有上場的選手。' : '產生 QR code 給選手掃描，每人限領一次。'}</span>
        </label>
        <label className="field">
          <span className="field-label">任務名稱</span>
          <input className="input" value={draft.title} maxLength={40} required onChange={(e) => set({ title: e.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">{isEvent ? '每場給幾點' : '掃描給幾點'}</span>
          <input className="input num" type="number" min={1} max={10000} value={draft.points} required onChange={(e) => set({ points: e.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">{isEvent ? '每人每週上限（點）' : '總領取人數上限'}</span>
          <input className="input num" type="number" min={1} value={draft.limit} placeholder="不限" onChange={(e) => set({ limit: e.target.value })} />
          <span className="field-hint">{isEvent ? '台北時間週一 00:00 起算。留空表示不限。' : '領完就不能再領。留空表示不限。'}</span>
        </label>
        <label className="field">
          <span className="field-label">開始時間</span>
          <input className="input" type="datetime-local" value={draft.startsAt} onChange={(e) => set({ startsAt: e.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">結束時間</span>
          <input className="input" type="datetime-local" value={draft.endsAt} onChange={(e) => set({ endsAt: e.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">任務圖</span>
          <input className="input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <span className="field-hint">PNG、JPG 或 WebP，2MB 以內。上傳後顯示在任務左側。{editing?.imageUrl ? '選了新圖會取代舊圖。' : ''}</span>
        </label>
      </div>
      <label className="field" style={{ marginTop: 'var(--space-4)' }}>
        <span className="field-label">說明</span>
        <span className="field-hint">顯示在選手的積分商城。</span>
        <textarea className="textarea" value={draft.description} maxLength={300} onChange={(e) => set({ description: e.target.value })} />
      </label>
      <label className="check" style={{ marginTop: 'var(--space-4)' }}>
        <input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} />
        啟用
      </label>
      <div className="cluster" style={{ marginTop: 'var(--space-4)' }}>
        <button type="submit" className="btn" disabled={save.pending}>
          {editing ? '儲存' : '新增任務'}
        </button>
        <button type="button" className="btn-link" onClick={onCancel}>
          取消
        </button>
      </div>
      {save.error && <ErrorNote message={save.error} />}
    </form>
  );
}

/** 另開視窗只放 QR 與任務名稱，方便列印張貼 */
async function printQr(m: StaffMission) {
  const svg = await api<string>(`/staff/missions/${m.id}/qr.svg`);
  const win = window.open('', '_blank', 'width=640,height=800');
  if (!win) return;
  const doc = win.document;
  doc.title = m.title;
  const style = doc.createElement('style');
  style.textContent =
    'body{font-family:system-ui,sans-serif;text-align:center;padding:40px}h1{font-size:32px;margin:0 0 8px}p{font-size:18px;margin:0 0 24px}.qr{width:min(80vw,420px);margin:0 auto}.qr svg{width:100%;height:auto}';
  doc.head.append(style);
  const h1 = doc.createElement('h1');
  h1.textContent = m.title;
  const p = doc.createElement('p');
  p.textContent = `用手機掃描，領取 ${m.points} 點`;
  const box = doc.createElement('div');
  box.className = 'qr';
  box.innerHTML = svg;
  doc.body.append(h1, p, box);
  win.focus();
  win.print();
}

function QrPanel({ mission, onClose }: { mission: StaffMission; onClose: () => void }) {
  const [version, setVersion] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const link = useResource<{ url: string }>(`/staff/missions/${mission.id}/qr?v=${version}`);
  const rotate = useAction(() => post<{ url: string }>(`/staff/missions/${mission.id}/rotate-qr`));
  const printing = useAction(() => printQr(mission));
  return (
    <section className={styles.panel} aria-label={`「${mission.title}」的 QR code`}>
      <div className={styles.qrLayout}>
        <img className={styles.qr} src={`/api/staff/missions/${mission.id}/qr.svg?v=${version}`} alt={`「${mission.title}」的任務 QR code`} />
        <div className="stack">
          <h2 className="section-title">{mission.title}</h2>
          <p>選手用手機相機或積分商城的掃描功能掃這張 QR code，就會領到 {mission.points} 點。</p>
          {link.data && <p className={styles.url}>{link.data.url}</p>}
          <div className="cluster">
            <button type="button" className="btn" disabled={printing.pending} onClick={() => void printing.run()}>
              列印
            </button>
            {confirming ? (
              <>
                <span>舊的 QR code 會立刻失效，已張貼的要換新。</span>
                <button
                  type="button"
                  className="btn btn-outline btn-small"
                  disabled={rotate.pending}
                  onClick={async () => {
                    if (await rotate.run()) {
                      setVersion((v) => v + 1);
                      setConfirming(false);
                    }
                  }}
                >
                  確定重新產生
                </button>
                <button type="button" className="btn-link" onClick={() => setConfirming(false)}>
                  取消
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-outline" onClick={() => setConfirming(true)}>
                重新產生 QR code
              </button>
            )}
            <button type="button" className="btn-link" onClick={onClose}>
              關閉
            </button>
          </div>
          {(rotate.error || printing.error) && <ErrorNote message={(rotate.error ?? printing.error)!} />}
        </div>
      </div>
    </section>
  );
}

export function Missions() {
  const list = useResource<StaffMission[]>('/staff/missions');
  const [editing, setEditing] = useState<StaffMission | 'new' | null>(null);
  const [showing, setShowing] = useState<StaffMission | null>(null);
  const [zoomed, setZoomed] = useState<StaffMission | null>(null);
  const zoomRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = zoomRef.current;
    if (!dialog) return;
    if (zoomed && !dialog.open) dialog.showModal();
    if (!zoomed && dialog.open) dialog.close();
  }, [zoomed]);
  const toggle = useAction((m: StaffMission) => patch<StaffMission>(`/staff/missions/${m.id}`, { active: !m.active }));

  const replace = (m: StaffMission) => {
    const rows = list.data ?? [];
    list.setData(rows.some((r) => r.id === m.id) ? rows.map((r) => (r.id === m.id ? m : r)) : [m, ...rows]);
  };

  return (
    <div className="page-wide">
      <h1 className="page-title">任務</h1>
      <p className="page-lede">
        選手完成任務會拿到點數，可以在積分商城兌換商品。每次發點都記在<Link to="/admin/shop/ledger">點數</Link>裡。
      </p>

      {editing === null && (
        <button type="button" className="btn" onClick={() => setEditing('new')}>
          新增任務
        </button>
      )}
      {editing !== null && (
        <MissionForm
          key={editing === 'new' ? 'new' : editing.id}
          editing={editing === 'new' ? null : editing}
          onSaved={(m) => {
            replace(m);
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
        />
      )}

      {showing && <QrPanel key={showing.id} mission={showing} onClose={() => setShowing(null)} />}

      {list.loading && !list.data && <Loading label="正在載入任務" />}
      {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}
      {toggle.error && <ErrorNote message={toggle.error} />}
      {list.data && list.data.length === 0 && <p className="muted section">還沒有任務。</p>}
      {list.data && list.data.length > 0 && (
        <div className="table-scroll table-stack section">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">任務</th>
                <th scope="col">類型</th>
                <th scope="col">規則</th>
                <th scope="col">期間</th>
                <th scope="col">已發出</th>
                <th scope="col">狀態</th>
                <th scope="col">
                  <span className="visually-hidden">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((m) => (
                <tr key={m.id} className={m.active ? undefined : styles.off}>
                  <td data-label="任務">
                    <span className={styles.productCell}>
                      {m.imageUrl && (
                        <button type="button" className={styles.thumbButton} aria-haspopup="dialog" aria-label={`放大「${m.title}」的圖片`} onClick={() => setZoomed(m)}>
                          <img className={styles.thumb} src={m.imageUrl} alt="" />
                        </button>
                      )}
                      <span className={styles.nameBlock}>
                        <strong>{m.title}</strong>
                        <span className="muted">更新於 {formatDateTime(m.updatedAt)}</span>
                      </span>
                    </span>
                  </td>
                  <td data-label="類型">{MISSION_KIND_LABELS[m.kind]}</td>
                  <td data-label="規則">{rule(m)}</td>
                  <td data-label="期間">{period(m)}</td>
                  <td data-label="已發出" className="num">
                    {m.claims} 次 / {m.pointsGranted} 點
                  </td>
                  <td data-label="狀態">{m.active ? '啟用中' : '已停用'}</td>
                  <td>
                    <div className={styles.rowActions}>
                      {m.kind === 'qr_scan' && (
                        <button type="button" className="btn btn-outline btn-small" onClick={() => setShowing(m)}>
                          QR code
                        </button>
                      )}
                      <button type="button" className="btn-link" onClick={() => setEditing(m)}>
                        編輯
                      </button>
                      <button
                        type="button"
                        className="btn-link"
                        disabled={toggle.pending}
                        onClick={async () => {
                          const next = await toggle.run(m);
                          if (next) replace(next);
                        }}
                      >
                        {m.active ? '停用' : '啟用'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <dialog
        ref={zoomRef}
        className={styles.viewer}
        aria-label={zoomed ? `「${zoomed.title}」的圖片` : '任務圖片'}
        onClose={() => setZoomed(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) setZoomed(null);
        }}
      >
        {zoomed?.imageUrl && (
          <button type="button" className={styles.viewerImage} aria-label="關閉放大圖片" onClick={() => setZoomed(null)}>
            <img src={zoomed.imageUrl} alt="" />
          </button>
        )}
        <form method="dialog" className={styles.viewerBar}>
          <button type="submit" className="btn btn-small">
            關閉
          </button>
        </form>
      </dialog>
    </div>
  );
}
