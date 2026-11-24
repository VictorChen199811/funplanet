import type { EventSummary, StaffEventDetail } from '@funplanet/shared';
import { useEffect, useState } from 'react';
import { FormDialog } from '../components/FormDialog';
import { ErrorNote, Loading } from '../components/marks';
import { api, post } from '../lib/api';
import { dateKey, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './admin.module.css';

const DAY_MS = 24 * 60 * 60 * 1000;

/** 台北時區 YYYY-MM-DD 往前或往後推幾天 */
function addDays(date: string, days: number): string {
  return dateKey(new Date(new Date(`${date}T00:00:00+08:00`).getTime() + days * DAY_MS));
}

const shift = (iso: string | null) => (iso === null ? null : new Date(new Date(iso).getTime() + DAY_MS).toISOString());

/** 把前一天的賽事設定搬到隔天；開放報名為複製當下，截止報名沒設定時為賽事開始；頂端圖片另外上傳 */
function copyBody(e: StaffEventDetail) {
  return {
    name: e.name,
    venueId: e.venueId,
    seasonId: e.seasonId,
    startsAt: shift(e.startsAt),
    capacity: e.capacity,
    entryFee: e.entryFee,
    participationPoints: e.participationPoints,
    attendancePoints: e.attendancePoints,
    avatarFrameId: e.avatarFrameId,
    customTitleId: e.customTitleId,
    rankingBarId: e.rankingBarId,
    game: e.game,
    format: e.format,
    formatOptions: e.formatOptions,
    registrationOpensAt: new Date().toISOString(),
    registrationClosesAt: shift(e.registrationClosesAt ?? e.startsAt),
    publicRoster: e.publicRoster,
    prizes: e.prizes,
    description: e.description,
    pointsRule: e.pointsRule,
  };
}

function imageError(file: File): string | null {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return '只接受 PNG、JPG 或 WebP 圖片';
  if (file.size > 2 * 1024 * 1024) return '圖片不可超過 2MB';
  return null;
}

function CoverPicker({ file, disabled, label, onPick }: { file: File | null; disabled: boolean; label: string; onPick: (file: File) => void }) {
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div className={styles.copyCover}>
      {preview && <img className={styles.copyCoverPreview} src={preview} alt={`${label} 頂端圖片預覽`} />}
      <label className="btn btn-outline btn-small">
        {file ? '更換圖片' : '選擇圖片'}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="visually-hidden"
          aria-label={`${label} 頂端圖片`}
          disabled={disabled}
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = '';
            if (!picked) return;
            const problem = imageError(picked);
            setError(problem);
            if (!problem) onPick(picked);
          }}
        />
      </label>
      {error && <p className="field-hint">{error}</p>}
    </div>
  );
}

function CopyForm({ initialDate, onDone }: { initialDate: string; onDone: (date: string) => void }) {
  const [target, setTarget] = useState(initialDate);
  const source = addDays(target, -1);
  const previous = useResource<EventSummary[]>(`/staff/events?date=${source}`);
  const existing = useResource<EventSummary[]>(`/staff/events?date=${target}`);
  /** 沒勾的來源賽事 id；預設全選，載入新的一天時不用重設 */
  const [unchecked, setUnchecked] = useState<Set<number>>(new Set());
  const [covers, setCovers] = useState<Record<number, File>>({});
  /** 來源賽事 id → 已建立的新賽事 id；中途失敗再按一次時不會重複建立 */
  const [created, setCreated] = useState<Record<number, number>>({});
  const [coverFailed, setCoverFailed] = useState<number[]>([]);

  const list = (previous.data ?? []).filter((e) => e.state !== 'cancelled');
  const picked = list.filter((e) => !unchecked.has(e.id));
  const missingCovers = picked.filter((e) => !covers[e.id]).length;

  const copy = useAction(async () => {
    const done = { ...created };
    const failed: number[] = [];
    for (const e of picked) {
      if (done[e.id] === undefined) {
        const detail = await api<StaffEventDetail>(`/staff/events/${e.id}`);
        const saved = await post<StaffEventDetail>('/staff/events', copyBody(detail));
        done[e.id] = saved.id;
        setCreated({ ...done });
      }
      const cover = covers[e.id];
      if (cover) {
        const data = new FormData();
        data.append('cover', cover);
        try {
          await api<StaffEventDetail>(`/staff/events/${done[e.id]}/cover`, { method: 'POST', body: data });
        } catch {
          failed.push(e.id);
        }
      }
    }
    setCoverFailed(failed);
    if (failed.length > 0) throw new Error(`賽事都已建立，但有 ${failed.length} 場的圖片沒有上傳成功，可以到賽事頁重新上傳。`);
    return done;
  });

  const run = async () => {
    const done = await copy.run();
    if (done) onDone(target);
  };

  const changeTarget = (value: string) => {
    if (!value) return;
    setTarget(value);
    setUnchecked(new Set());
    setCovers({});
    setCreated({});
    setCoverFailed([]);
    copy.setError(null);
  };

  const toggle = (id: number, checked: boolean) =>
    setUnchecked((prev) => {
      const next = new Set(prev);
      if (checked) next.delete(id);
      else next.add(id);
      return next;
    });

  const allChecked = list.length > 0 && picked.length === list.length;

  return (
    <div className="stack">
      <p className="field-hint">
        勾選要複製的賽事，連同時間、報名、賽制、積分、獎品與裝飾一起複製到這天，時間順延一天；每場只要選新的頂端圖片。新賽事會存成「未公開」。
      </p>
      <div className={styles.toolbar}>
        <label className="field">
          <span className="field-label">建立到哪一天</span>
          <input className="input" type="date" value={target} required disabled={copy.pending} onChange={(e) => changeTarget(e.target.value)} />
        </label>
        <span className="muted">從 {source} 複製</span>
      </div>
      {previous.loading && !previous.data && <Loading label="正在載入前一天的賽事" />}
      {previous.error && <ErrorNote message={previous.error} onRetry={previous.reload} />}
      {previous.data && list.length === 0 && <p className="muted">{source} 沒有可以複製的賽事。</p>}
      {list.length > 0 && (
        <>
          {(existing.data?.length ?? 0) > 0 && Object.keys(created).length === 0 && (
            <p className="notice">{target} 已經有 {existing.data!.length} 場賽事，複製前請確認不會重複建立。</p>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={allChecked}
              disabled={copy.pending}
              onChange={(e) => setUnchecked(e.target.checked ? new Set() : new Set(list.map((ev) => ev.id)))}
            />
            全選（{picked.length}／{list.length}）
          </label>
          <ul>
            {list.map((e) => {
              const checked = !unchecked.has(e.id);
              return (
                <li key={e.id} className={styles.copyRow}>
                  <label className={`check ${styles.copyPick}`}>
                    <input type="checkbox" checked={checked} disabled={copy.pending || created[e.id] !== undefined} onChange={(ev) => toggle(e.id, ev.target.checked)} />
                    <span>
                      <strong>{e.name}</strong>
                      <span className={`muted ${styles.copyMeta}`}>
                        {formatTime(e.startsAt)}・名額 {e.capacity}
                        {created[e.id] !== undefined && !coverFailed.includes(e.id) && '・已建立'}
                        {coverFailed.includes(e.id) && '・已建立，圖片未上傳'}
                      </span>
                    </span>
                  </label>
                  {checked && (
                    <CoverPicker
                      file={covers[e.id] ?? null}
                      label={e.name}
                      disabled={copy.pending}
                      onPick={(file) => setCovers((prev) => ({ ...prev, [e.id]: file }))}
                    />
                  )}
                </li>
              );
            })}
          </ul>
          {/* 送出列固定在視窗底部，手機上不用捲到最下面才按得到 */}
          <div className={styles.copyFooter}>
            {missingCovers > 0 && <p className="field-hint">還有 {missingCovers} 場沒選圖片，沒選的會建立成沒有頂端圖片的賽事。</p>}
            {copy.error && <ErrorNote message={copy.error} />}
            <button type="button" className="btn" disabled={copy.pending || picked.length === 0} onClick={run}>
              {copy.pending ? '建立中…' : picked.length === 0 ? '請勾選要複製的賽事' : `複製 ${picked.length} 場賽事到 ${target}`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** 「複製前一天」彈出視窗；每次打開都重新載入並預設全選 */
export function CopyPreviousDayDialog({ open, date, onClose, onDone }: { open: boolean; date: string; onClose: () => void; onDone: (date: string) => void }) {
  return (
    <FormDialog open={open} title="複製前一天的賽事" onClose={onClose} wide>
      {open && <CopyForm initialDate={date} onDone={onDone} />}
    </FormDialog>
  );
}
