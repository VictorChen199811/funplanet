import type { EventSummary, StaffEventDetail } from '@funplanet/shared';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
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

/** 把前一天的賽事設定原樣搬到隔天；頂端圖片另外上傳 */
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
    registrationOpensAt: shift(e.registrationOpensAt),
    registrationClosesAt: shift(e.registrationClosesAt),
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

function CoverPicker({ file, disabled, onPick }: { file: File | null; disabled: boolean; onPick: (file: File) => void }) {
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
    <div className="stack">
      {preview && <img className={styles.poster} src={preview} alt="頂端圖片預覽" />}
      <label className="btn btn-outline btn-small">
        {file ? '更換圖片' : '選擇頂端圖片'}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="visually-hidden"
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

export function CopyPreviousDay() {
  const navigate = useNavigate();
  const [target, setTarget] = useState(() => dateKey());
  const source = addDays(target, -1);
  const previous = useResource<EventSummary[]>(`/staff/events?date=${source}`);
  const existing = useResource<EventSummary[]>(`/staff/events?date=${target}`);
  const [covers, setCovers] = useState<Record<number, File>>({});
  /** 來源賽事 id → 已建立的新賽事 id；中途失敗再按一次時不會重複建立 */
  const [created, setCreated] = useState<Record<number, number>>({});
  const [coverFailed, setCoverFailed] = useState<number[]>([]);

  const list = (previous.data ?? []).filter((e) => e.state !== 'cancelled');
  const missingCovers = list.filter((e) => !covers[e.id]).length;

  const copy = useAction(async () => {
    const done = { ...created };
    const failed: number[] = [];
    for (const e of list) {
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
    if (done) navigate('/admin');
  };

  const changeTarget = (value: string) => {
    if (!value) return;
    setTarget(value);
    setCovers({});
    setCreated({});
    setCoverFailed([]);
    copy.setError(null);
  };

  const createdCount = Object.keys(created).length;

  return (
    <details className={styles.formSection} open>
      <summary className={styles.formSectionTitle}>複製前一天的賽事</summary>
      <p className="field-hint">
        把前一天的所有賽事（已取消的除外）連同時間、報名、賽制、積分、獎品與裝飾一起複製到這天，時間順延一天；每場只要選新的頂端圖片。新賽事會存成「未公開」。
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
          {(existing.data?.length ?? 0) > 0 && createdCount === 0 && (
            <p className="notice">{target} 已經有 {existing.data!.length} 場賽事，複製前請確認不會重複建立。</p>
          )}
          <ul className="stack">
            {list.map((e) => (
              <li key={e.id} className={styles.copyRow}>
                <div>
                  <strong>{e.name}</strong>
                  <p className="muted">
                    {formatTime(e.startsAt)}・名額 {e.capacity}
                    {created[e.id] !== undefined && !coverFailed.includes(e.id) && '・已建立'}
                    {coverFailed.includes(e.id) && '・已建立，圖片未上傳'}
                  </p>
                </div>
                <CoverPicker
                  file={covers[e.id] ?? null}
                  disabled={copy.pending}
                  onPick={(file) => setCovers((prev) => ({ ...prev, [e.id]: file }))}
                />
              </li>
            ))}
          </ul>
          {missingCovers > 0 && <p className="field-hint">還有 {missingCovers} 場沒選圖片，沒選的會建立成沒有頂端圖片的賽事。</p>}
          <div className="cluster">
            <button type="button" className="btn" disabled={copy.pending} onClick={run}>
              {copy.pending ? '建立中…' : `複製 ${list.length} 場賽事到 ${target}`}
            </button>
          </div>
          {copy.error && <ErrorNote message={copy.error} />}
        </>
      )}
    </details>
  );
}
