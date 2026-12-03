import { MISSION_KIND_LABELS, MISSION_KINDS, MISSION_REPEAT_LABELS, MISSION_REPEATS, type MissionCodePrint, type MissionCodeStats, type MissionKind, type MissionRepeat, type StaffMission } from '@funplanet/shared';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { api, del, patch, post } from '../lib/api';
import { formatDate, formatDateTime, fromLocalInput, toLocalInput } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { useStaff } from './staff';
import styles from './rewards.module.css';

interface Draft {
  kind: MissionKind;
  title: string;
  description: string;
  points: string;
  limit: string;
  repeat: MissionRepeat;
  startsAt: string;
  endsAt: string;
  active: boolean;
  listed: boolean;
}

const EMPTY: Draft = { kind: 'qr_scan', title: '', description: '', points: '5', limit: '', repeat: 'none', startsAt: '', endsAt: '', active: true, listed: true };

function toDraft(m: StaffMission): Draft {
  const limit = 'weeklyCap' in m.config ? m.config.weeklyCap : 'totalLimit' in m.config ? m.config.totalLimit : null;
  return {
    kind: m.kind,
    title: m.title,
    description: m.description,
    points: String(m.points),
    limit: limit ? String(limit) : '',
    repeat: 'repeat' in m.config ? m.config.repeat : 'none',
    startsAt: toLocalInput(m.startsAt),
    endsAt: toLocalInput(m.endsAt),
    active: m.active,
    listed: m.listed,
  };
}

function payload(d: Draft) {
  const limit = d.limit.trim() ? Number(d.limit) : null;
  return {
    title: d.title,
    description: d.description,
    points: Number(d.points),
    config: d.kind === 'event_participation' ? { weeklyCap: limit } : d.kind === 'qr_scan' ? { totalLimit: limit, repeat: d.repeat } : {},
    startsAt: fromLocalInput(d.startsAt),
    endsAt: fromLocalInput(d.endsAt),
    active: d.active,
    listed: d.listed,
  };
}

function rule(m: StaffMission): string {
  if ('weeklyCap' in m.config) return m.config.weeklyCap ? `每場 +${m.points}，每週上限 ${m.config.weeklyCap}` : `每場 +${m.points}，不限週上限`;
  if ('totalLimit' in m.config) {
    const each = m.config.repeat === 'none' ? '每人一次' : `每人${MISSION_REPEAT_LABELS[m.config.repeat]}`;
    const cap = m.config.totalLimit ? `，總共限 ${m.config.totalLimit} ${m.config.repeat === 'none' ? '人' : '次'}` : '';
    return `${each} +${m.points}${cap}`;
  }
  if (m.kind === 'qr_single_use') return `每張 +${m.points}，每張限用一次，可重複完成`;
  if (m.kind === 'manual') return `只顯示，+${m.points} 由其他功能發點`;
  if (m.kind === 'signup') return `填完選手資料自動發 +${m.points}，每人一次`;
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
      ? await patch<StaffMission>(`/staff/missions/${editing.id}`, { ...payload(draft), ...(draft.kind !== editing.kind ? { kind: draft.kind } : {}) })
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
  const isSingleUse = draft.kind === 'qr_single_use';
  const isManual = draft.kind === 'manual';
  const isScan = draft.kind === 'qr_scan';
  const isSignup = draft.kind === 'signup';
  // 建立後類型不能改；唯一例外是掃描 QR code 任務可以改成註冊會員自動發放
  const convertible = editing?.kind === 'qr_scan';
  const converting = editing !== null && editing.kind !== draft.kind;
  const kindHint = isSignup
    ? converting
      ? '儲存後原本的 QR code 會失效；掃碼領過的人不會重複拿，其他已填完選手資料的會員（含小孩帳號）會立刻補發並收到推播通知。'
      : '選手第一次填完選手資料時自動發點並推播通知（小孩帳號在家長建立時就發，推播給家長），每人一次；儲存後也會補發給已填完資料、還沒拿過的會員。'
    : isEvent
    ? '賽事完賽結算時，自動發給有上場的選手。'
    : isSingleUse
      ? '產生多張 QR code，每張掃一次就失效；同一人掃不同張可以重複領。'
      : isManual
        ? '只顯示在選手的任務列表，不會自動發點；點數由一番賞達人、夾娃娃等其他功能發。'
        : '產生 QR code 給選手掃描，可以設定每人只能領一次，或每天、每週、每月可以再領。';

  return (
    <form className={styles.panel} onSubmit={submit}>
      <h2 className="section-title">{editing ? `編輯「${editing.title}」` : '新增任務'}</h2>
      <div className="form-grid">
        <label className="field">
          <span className="field-label">任務類型</span>
          {editing && !convertible ? (
            <span className={styles.fixed}>{MISSION_KIND_LABELS[draft.kind]}</span>
          ) : editing ? (
            <select className="select" value={draft.kind} onChange={(e) => set({ kind: e.target.value as MissionKind })}>
              {(['qr_scan', 'signup'] as const).map((k) => (
                <option key={k} value={k}>
                  {MISSION_KIND_LABELS[k]}
                </option>
              ))}
            </select>
          ) : (
            <select className="select" value={draft.kind} onChange={(e) => set({ kind: e.target.value as MissionKind, limit: '', repeat: 'none' })}>
              {MISSION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {MISSION_KIND_LABELS[k]}
                </option>
              ))}
            </select>
          )}
          <span className="field-hint">{kindHint}</span>
        </label>
        <label className="field">
          <span className="field-label">任務名稱</span>
          <input className="input" value={draft.title} maxLength={40} required onChange={(e) => set({ title: e.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">{isEvent ? '每場給幾點' : isManual ? '顯示的點數' : isSignup ? '註冊給幾點' : '掃描給幾點'}</span>
          <input className="input num" type="number" min={1} max={10000} value={draft.points} required onChange={(e) => set({ points: e.target.value })} />
        </label>
        {isScan && (
          <label className="field">
            <span className="field-label">重複</span>
            <select className="select" value={draft.repeat} onChange={(e) => set({ repeat: e.target.value as MissionRepeat })}>
              {MISSION_REPEATS.map((r) => (
                <option key={r} value={r}>
                  {MISSION_REPEAT_LABELS[r]}
                </option>
              ))}
            </select>
            <span className="field-hint">以台北時間計：每天 00:00 換日、每週一換週、每月 1 日換月，換期後同一人可以再領。</span>
          </label>
        )}
        {(isEvent || isScan) && (
          <label className="field">
            <span className="field-label">{isEvent ? '每人每週上限（點）' : draft.repeat === 'none' ? '總領取人數上限' : '總領取次數上限'}</span>
            <input className="input num" type="number" min={1} value={draft.limit} placeholder="不限" onChange={(e) => set({ limit: e.target.value })} />
            <span className="field-hint">{isEvent ? '台北時間週一 00:00 起算。留空表示不限。' : '所有選手合計，領完就不能再領。留空表示不限。'}</span>
          </label>
        )}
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
        <span className="field-hint">顯示在選手的點數商城。</span>
        <textarea className="textarea" value={draft.description} maxLength={300} onChange={(e) => set({ description: e.target.value })} />
      </label>
      <label className="check" style={{ marginTop: 'var(--space-4)' }}>
        <input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} />
        啟用
      </label>
      <label className="check" style={{ marginTop: 'var(--space-2)' }}>
        <input type="checkbox" checked={draft.listed} onChange={(e) => set({ listed: e.target.checked })} />
        顯示在商城的任務列表
      </label>
      <span className="field-hint">不顯示時選手在商城看不到這個任務，但仍然可以掃碼、參賽或註冊完成。</span>
      <div className="cluster" style={{ marginTop: 'var(--space-4)' }}>
        <button type="submit" className="btn" disabled={save.pending}>
          {editing ? '儲存' : '新增任務'}
        </button>
        <button type="button" className="btn btn-outline btn-small" onClick={onCancel}>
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

/** 把 QR code 畫成一張直式 PNG（任務名稱、點數、QR），下載後可以直接傳給別人或貼到社群 */
async function downloadQrImage(m: StaffMission, version: number) {
  const SIZE = 1080;
  const QR = 840;
  const svg = await api<string>(`/staff/missions/${m.id}/qr.svg?v=${version}`);
  // QR 的 SVG 只有 viewBox，沒有寬高時畫進 canvas 會變成預設大小，先補上寬高
  const sized = svg.replace('<svg', `<svg width="${QR}" height="${QR}"`);
  const src = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('QR code 圖片載入失敗，請重新整理後再試'));
      img.src = src;
    });
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = 1320;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('這個瀏覽器不支援產生圖片');
    const font = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    // 名稱太長就縮小字級，最小 40px
    let titleSize = 72;
    ctx.font = `700 ${titleSize}px ${font}`;
    while (titleSize > 40 && ctx.measureText(m.title).width > SIZE - 120) {
      titleSize -= 4;
      ctx.font = `700 ${titleSize}px ${font}`;
    }
    ctx.fillText(m.title, SIZE / 2, 150, SIZE - 120);
    ctx.font = `400 40px ${font}`;
    ctx.fillText(`用手機掃描，領取 ${m.points} 點`, SIZE / 2, 230);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, (SIZE - QR) / 2, 320, QR, QR);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('產生圖片失敗，請再試一次');
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = `${m.title}-QR.png`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  } finally {
    URL.revokeObjectURL(src);
  }
}

/** 懸浮視窗：一掛上就打開；按 Esc、點背景或面板裡的關閉都會呼叫 onClose */
function MissionDialog({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  // 不在清除時呼叫 close()：卸載時元素移除就會關閉，手動 close() 的 close 事件會晚到、誤關剛重開的視窗
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={styles.qrDialog}
      aria-label={label}
      onCancel={(event) => {
        // Esc 由我們自己關：有些瀏覽器按 Esc 關掉後不一定再送 close 事件
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (!ref.current?.open) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

/** 一次性 QR 排成一頁多張，每張旁邊標編號，方便剪開發放 */
function printCodeSheet(win: Window, m: StaffMission, codes: MissionCodePrint[]) {
  const doc = win.document;
  doc.title = `${m.title}（${codes.length} 張）`;
  const style = doc.createElement('style');
  style.textContent =
    'body{font-family:system-ui,sans-serif;margin:0;padding:16px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.card{border:1px dashed #999;padding:12px;text-align:center;break-inside:avoid}.card h2{font-size:15px;margin:0 0 4px}.card p{font-size:12px;margin:0 0 6px}.card svg{width:100%;height:auto}.no{font-family:ui-monospace,monospace;font-size:11px;color:#555}';
  doc.head.append(style);
  const grid = doc.createElement('div');
  grid.className = 'grid';
  for (const c of codes) {
    const card = doc.createElement('div');
    card.className = 'card';
    const h2 = doc.createElement('h2');
    h2.textContent = m.title;
    const p = doc.createElement('p');
    p.textContent = `掃描領取 ${m.points} 點・限用一次`;
    const box = doc.createElement('div');
    box.innerHTML = c.svg;
    const no = doc.createElement('div');
    no.className = 'no';
    no.textContent = `#${c.id}`;
    card.append(h2, p, box, no);
    grid.append(card);
  }
  doc.body.append(grid);
  win.focus();
  win.print();
}

/** 先在點擊當下開視窗，避免等 API 回來後被瀏覽器擋掉 */
function openPrintWindow(): Window {
  const win = window.open('', '_blank', 'width=900,height=1000');
  if (!win) throw new Error('瀏覽器擋住了列印視窗，請允許這個網站開啟彈出式視窗');
  return win;
}

function CodesPanel({ mission, onClose }: { mission: StaffMission; onClose: () => void }) {
  const { can } = useStaff();
  const canEdit = can('admin');
  const stats = useResource<MissionCodeStats>(`/staff/missions/${mission.id}/codes`);
  const [count, setCount] = useState('30');
  const [confirming, setConfirming] = useState(false);
  const create = useAction(async () => {
    const win = openPrintWindow();
    try {
      const res = await post<{ stats: MissionCodeStats; codes: MissionCodePrint[] }>(`/staff/missions/${mission.id}/codes`, { count: Number(count) });
      stats.setData(res.stats);
      printCodeSheet(win, mission, res.codes);
    } catch (err) {
      win.close();
      throw err;
    }
  });
  const reprint = useAction(async () => {
    const win = openPrintWindow();
    try {
      const codes = await api<MissionCodePrint[]>(`/staff/missions/${mission.id}/codes/print`);
      if (codes.length === 0) throw new Error('沒有未使用的 QR code');
      printCodeSheet(win, mission, codes);
    } catch (err) {
      win.close();
      throw err;
    }
  });
  const voidAll = useAction(() => post<{ voided: number; stats: MissionCodeStats }>(`/staff/missions/${mission.id}/codes/void`));
  const s = stats.data;
  const error = create.error ?? reprint.error ?? voidAll.error;

  return (
    <div className={styles.dialogBody}>
      <div className="stack">
        <h2 className="section-title">{mission.title}</h2>
        <p>每張 QR code 掃一次就失效，掃到的人拿 {mission.points} 點。同一位選手掃不同張可以重複領。</p>
        {stats.error && <ErrorNote message={stats.error} onRetry={stats.reload} />}
        {s && (
          <dl className={styles.codeStats}>
            <div>
              <dt>已產生</dt>
              <dd className="num">{s.total}</dd>
            </div>
            <div>
              <dt>已使用</dt>
              <dd className="num">{s.claimed}</dd>
            </div>
            <div>
              <dt>未使用</dt>
              <dd className="num">{s.unused}</dd>
            </div>
            <div>
              <dt>已作廢</dt>
              <dd className="num">{s.voided}</dd>
            </div>
          </dl>
        )}
        {canEdit && (
          <form
            className="cluster"
            onSubmit={(e) => {
              e.preventDefault();
              void create.run();
            }}
          >
            <label className="field">
              <span className="field-label">產生張數</span>
              <input className="input num" type="number" min={1} max={200} required value={count} onChange={(e) => setCount(e.target.value)} />
              <span className="field-hint">一次最多 200 張，產生後直接開列印。</span>
            </label>
            <button type="submit" className="btn" disabled={create.pending}>
              產生並列印
            </button>
          </form>
        )}
        <div className="cluster">
          <button type="button" className="btn btn-outline" disabled={reprint.pending || !s || s.unused === 0} onClick={() => void reprint.run()}>
            重印未使用的 QR code
          </button>
          {!canEdit ? null : confirming ? (
            <>
              <span>未使用的 {s?.unused ?? 0} 張會立刻失效，已發出去的掃了也拿不到點。</span>
              <button
                type="button"
                className="btn btn-outline btn-small"
                disabled={voidAll.pending}
                onClick={async () => {
                  const res = await voidAll.run();
                  if (res) {
                    stats.setData(res.stats);
                    setConfirming(false);
                  }
                }}
              >
                確定作廢
              </button>
              <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirming(false)}>
                取消
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-outline" disabled={!s || s.unused === 0} onClick={() => setConfirming(true)}>
              作廢未使用的 QR code
            </button>
          )}
          <button type="button" className="btn btn-outline btn-small" onClick={onClose}>
            關閉
          </button>
        </div>
        {error && <ErrorNote message={error} />}
      </div>
    </div>
  );
}

function QrPanel({ mission, onClose }: { mission: StaffMission; onClose: () => void }) {
  const { can } = useStaff();
  const [version, setVersion] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const link = useResource<{ url: string }>(`/staff/missions/${mission.id}/qr?v=${version}`);
  const rotate = useAction(() => post<{ url: string }>(`/staff/missions/${mission.id}/rotate-qr`));
  const printing = useAction(() => printQr(mission));
  const downloading = useAction(() => downloadQrImage(mission, version));
  return (
    <div className={styles.dialogBody}>
      <div className={styles.qrLayout}>
        <img className={styles.qr} src={`/api/staff/missions/${mission.id}/qr.svg?v=${version}`} alt={`「${mission.title}」的任務 QR code`} />
        <div className="stack">
          <h2 className="section-title">{mission.title}</h2>
          <p>選手用手機相機或點數商城的掃描功能掃這張 QR code，就會領到 {mission.points} 點。</p>
          {link.data && <p className={styles.url}>{link.data.url}</p>}
          <div className="cluster">
            <button type="button" className="btn" disabled={downloading.pending} onClick={() => void downloading.run()}>
              {downloading.pending ? '產生圖片中…' : '下載圖片'}
            </button>
            <button type="button" className="btn btn-outline" disabled={printing.pending} onClick={() => void printing.run()}>
              列印
            </button>
            {!can('admin') ? null : confirming ? (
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
                <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirming(false)}>
                  取消
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-outline" onClick={() => setConfirming(true)}>
                重新產生 QR code
              </button>
            )}
            <button type="button" className="btn btn-outline btn-small" onClick={onClose}>
              關閉
            </button>
          </div>
          {(rotate.error || printing.error || downloading.error) && <ErrorNote message={(rotate.error ?? printing.error ?? downloading.error)!} />}
        </div>
      </div>
    </div>
  );
}

export function Missions() {
  const { can } = useStaff();
  const canEdit = can('admin');
  const list = useResource<StaffMission[]>('/staff/missions');
  const [editing, setEditing] = useState<StaffMission | 'new' | null>(null);
  const [showing, setShowing] = useState<StaffMission | null>(null);
  const [zoomed, setZoomed] = useState<StaffMission | null>(null);
  const zoomRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // 表單開在清單上方；從清單下方按「編輯」時要捲過去，不然看起來像沒反應
  useEffect(() => {
    if (!editing) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    panelRef.current?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  }, [editing]);

  useEffect(() => {
    const dialog = zoomRef.current;
    if (!dialog) return;
    if (zoomed && !dialog.open) dialog.showModal();
    if (!zoomed && dialog.open) dialog.close();
  }, [zoomed]);
  const toggle = useAction((m: StaffMission) => patch<StaffMission>(`/staff/missions/${m.id}`, { active: !m.active }));
  const [deleting, setDeleting] = useState<number | null>(null);
  const remove = useAction(async (m: StaffMission) => {
    await del<void>(`/staff/missions/${m.id}`);
    return m;
  });

  const replace = (m: StaffMission) => {
    const rows = list.data ?? [];
    list.setData(rows.some((r) => r.id === m.id) ? rows.map((r) => (r.id === m.id ? m : r)) : [m, ...rows]);
  };

  return (
    <div className="page-wide">
      <h1 className="page-title">任務</h1>
      <p className="page-lede">
        選手完成任務會拿到點數，可以在點數商城兌換商品。每次發點都記在<Link to="/admin/shop/ledger">點數</Link>裡。
      </p>

      {canEdit && editing === null && (
        <button type="button" className="btn" onClick={() => setEditing('new')}>
          新增任務
        </button>
      )}
      <div ref={panelRef} className={styles.panelAnchor}>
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
      </div>

      {showing?.kind === 'qr_scan' && (
        <MissionDialog key={showing.id} label={`「${showing.title}」的 QR code`} onClose={() => setShowing(null)}>
          <QrPanel mission={showing} onClose={() => setShowing(null)} />
        </MissionDialog>
      )}
      {showing?.kind === 'qr_single_use' && (
        <MissionDialog key={showing.id} label={`「${showing.title}」的一次性 QR code`} onClose={() => setShowing(null)}>
          <CodesPanel mission={showing} onClose={() => setShowing(null)} />
        </MissionDialog>
      )}

      {list.loading && !list.data && <Loading label="正在載入任務" />}
      {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}
      {(toggle.error || remove.error) && <ErrorNote message={(toggle.error ?? remove.error)!} />}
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
                  <td data-label="狀態">
                    {m.active ? '啟用中' : '已停用'}
                    {!m.listed && <span className="muted">・不顯示在商城</span>}
                  </td>
                  <td>
                    <div className={styles.rowActions}>
                      {(m.kind === 'qr_scan' || m.kind === 'qr_single_use') && (
                        <button type="button" className="btn btn-outline btn-small" onClick={() => setShowing(m)}>
                          QR code
                        </button>
                      )}
                      {canEdit && (
                        <>
                          <button type="button" className="btn btn-outline btn-small" onClick={() => setEditing(m)}>
                            編輯
                          </button>
                          <button
                            type="button"
                            className={m.active ? 'btn btn-outline btn-small btn-danger' : 'btn btn-outline btn-small'}
                            disabled={toggle.pending}
                            onClick={async () => {
                              const next = await toggle.run(m);
                              if (next) replace(next);
                            }}
                          >
                            {m.active ? '停用' : '啟用'}
                          </button>
                          {deleting === m.id ? (
                            <span className={styles.rowActions}>
                              <span>
                                {m.claims > 0 ? `已發出的 ${m.pointsGranted} 點不受影響，` : ''}刪除後 QR code 掃了拿不到點，也不能復原。
                              </span>
                              <button
                                type="button"
                                className="btn btn-outline btn-small btn-danger"
                                disabled={remove.pending}
                                onClick={async () => {
                                  const gone = await remove.run(m);
                                  if (!gone) return;
                                  list.setData((list.data ?? []).filter((r) => r.id !== gone.id));
                                  setDeleting(null);
                                  if (editing !== null && editing !== 'new' && editing.id === gone.id) setEditing(null);
                                }}
                              >
                                確定刪除
                              </button>
                              <button type="button" className="btn btn-outline btn-small" disabled={remove.pending} onClick={() => setDeleting(null)}>
                                取消
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-outline btn-small btn-danger"
                              aria-label={`刪除「${m.title}」`}
                              onClick={() => {
                                remove.setError(null);
                                setDeleting(m.id);
                              }}
                            >
                              刪除
                            </button>
                          )}
                        </>
                      )}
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
