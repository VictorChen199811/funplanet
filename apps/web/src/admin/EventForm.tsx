import { EVENT_FORMATS, FORMAT_LABELS, prizePlace, type EventFormat, type EventPrize, type FormatOptions, type StaffEventDetail } from '@funplanet/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { api, patch, post } from '../lib/api';
import { useApp } from '../lib/app';
import { fromLocalInput, toLocalInput } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './admin.module.css';

interface PrizeDraft {
  name: string;
}

interface FormState {
  name: string;
  venueId: string;
  seasonId: number | null;
  startsAt: string;
  capacity: number;
  entryFee: number;
  format: EventFormat;
  formatOptions: FormatOptions;
  registrationOpensAt: string;
  registrationClosesAt: string;
  publicRoster: boolean;
  prizes: PrizeDraft[];
  description: string;
}

const emptyPrize = (): PrizeDraft => ({ name: '' });

function blank(venueId: string, seasonId: number | null): FormState {
  return {
    name: '',
    venueId,
    seasonId,
    startsAt: '',
    capacity: 16,
    entryFee: 0,
    format: 'single_elimination',
    formatOptions: { seeding: 'random', thirdPlaceMatch: true, swissRounds: 4, pointsToWin: 4, placings: null, playoffSize: null, maxEntries: 1 },
    registrationOpensAt: '',
    registrationClosesAt: '',
    publicRoster: true,
    prizes: [emptyPrize()],
    description: '',
  };
}

function fromEvent(e: StaffEventDetail): FormState {
  return {
    name: e.name,
    venueId: e.venueId,
    seasonId: e.seasonId,
    startsAt: toLocalInput(e.startsAt),
    capacity: e.capacity,
    entryFee: e.entryFee,
    format: e.format,
    formatOptions: e.formatOptions,
    registrationOpensAt: toLocalInput(e.registrationOpensAt),
    registrationClosesAt: toLocalInput(e.registrationClosesAt),
    publicRoster: e.publicRoster,
    prizes: e.prizes.length > 0 ? e.prizes.map(toDraft) : [emptyPrize()],
    description: e.description,
  };
}

function toDraft(prize: EventPrize): PrizeDraft {
  return { name: prize.name };
}

function toPrizes(rows: PrizeDraft[]): EventPrize[] {
  let end = rows.length;
  while (end > 0 && !rows[end - 1]!.name.trim()) end -= 1;
  const kept = rows.slice(0, end);
  const missing = kept.findIndex((row) => !row.name.trim());
  if (missing >= 0) throw new Error(`請填寫${prizePlace(missing)}的獎品`);
  return kept.map((row) => ({ name: row.name.trim() }));
}

function optionalNumber(value: string): number | null {
  return value === '' ? null : Number(value);
}

function imageError(file: File): string | null {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return '只接受 PNG、JPG 或 WebP 圖片';
  if (file.size > 2 * 1024 * 1024) return '圖片不可超過 2MB';
  return null;
}

export function EventForm() {
  const { id } = useParams();
  const { config } = useApp();
  const navigate = useNavigate();
  const existing = useResource<StaffEventDetail>(id ? `/staff/events/${id}` : null);
  const [form, setForm] = useState<FormState | null>(id ? null : blank(config.venues[0]?.id ?? '', config.currentSeasonId));
  const [createdId, setCreatedId] = useState<number | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [removeCover, setRemoveCover] = useState(false);

  useEffect(() => {
    if (existing.data && !form) setForm(fromEvent(existing.data));
  }, [existing.data, form]);

  useEffect(() => {
    if (!coverFile) {
      setCoverPreview(null);
      return;
    }
    const url = URL.createObjectURL(coverFile);
    setCoverPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [coverFile]);

  const save = useAction(async (f: FormState) => {
    const body = {
      ...f,
      prizes: toPrizes(f.prizes),
      startsAt: fromLocalInput(f.startsAt),
      registrationOpensAt: fromLocalInput(f.registrationOpensAt),
      registrationClosesAt: fromLocalInput(f.registrationClosesAt),
    };
    const eventId = id ?? (createdId !== null ? String(createdId) : null);
    let saved: StaffEventDetail;
    if (eventId) {
      const locked = existing.data?.state === 'running';
      const { format, formatOptions, ...rest } = body;
      saved = await patch<StaffEventDetail>(`/staff/events/${eventId}`, locked ? rest : { ...rest, format, formatOptions });
    } else {
      saved = await post<StaffEventDetail>('/staff/events', body);
      setCreatedId(saved.id);
    }
    if (coverFile) {
      const data = new FormData();
      data.append('cover', coverFile);
      saved = await api<StaffEventDetail>(`/staff/events/${saved.id}/cover`, { method: 'POST', body: data });
    } else if (removeCover && existing.data?.coverUrl) {
      saved = await api<StaffEventDetail>(`/staff/events/${saved.id}/cover`, { method: 'DELETE' });
    }
    return saved;
  });

  if (id && !form) return <div className="page">{existing.error ? <ErrorNote message={existing.error} /> : <Loading />}</div>;
  if (!form) return null;
  if (existing.data && (existing.data.state === 'finished' || existing.data.state === 'cancelled')) {
    return (
      <div className="page">
        <h1 className="page-title">{existing.data.name}</h1>
        <p>已結束或已取消的賽事無法修改。</p>
        <Link to={`/admin/events/${id}`}>回到賽事</Link>
      </div>
    );
  }

  const formatLocked = existing.data?.state === 'running';
  const savedAlready = id !== undefined || createdId !== null;
  const shownCover = coverPreview ?? (removeCover ? null : (existing.data?.coverUrl ?? null));
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm({ ...form, [key]: value });
  const setOpt = <K extends keyof FormatOptions>(key: K, value: FormatOptions[K]) => setForm({ ...form, formatOptions: { ...form.formatOptions, [key]: value } });
  const thirdForced = (form.formatOptions.placings ?? 0) >= 3;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const saved = await save.run(form);
    if (saved) navigate(`/admin/events/${saved.id}`);
  };

  return (
    <div className="page">
      <h1 className="page-title">{id ? '編輯賽事' : '建立賽事'}</h1>
      {!id && <p className="page-lede">新賽事會先存成「未公開」，確認內容後再到賽事頁開放報名。</p>}
      <form className="form-grid" onSubmit={submit}>
        <label className="field">
          <span className="field-label">賽事名稱</span>
          <input className="input" value={form.name} maxLength={40} required onChange={(e) => set('name', e.target.value)} />
        </label>
        <div className="field">
          <span className="field-label">頂端圖片</span>
          <span className="field-hint">顯示在這場賽事頁的最上方。PNG、JPG 或 WebP，2MB 以內。儲存時會一起上傳。</span>
          {shownCover ? <img className={styles.poster} src={shownCover} alt="頂端圖片預覽" /> : <p className="muted">還沒有頂端圖片。</p>}
          <div className="cluster">
            <label className="btn btn-outline btn-small">
              {shownCover ? '更換圖片' : '選擇圖片'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="visually-hidden"
                disabled={save.pending}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  const problem = imageError(file);
                  if (problem) {
                    setCoverError(problem);
                    return;
                  }
                  setCoverError(null);
                  setRemoveCover(false);
                  setCoverFile(file);
                }}
              />
            </label>
            {shownCover && (
              <button
                type="button"
                className="btn-link"
                disabled={save.pending}
                onClick={() => {
                  setCoverFile(null);
                  setRemoveCover(true);
                  setCoverError(null);
                }}
              >
                移除圖片
              </button>
            )}
          </div>
          {coverError && <p className="field-hint">{coverError}</p>}
        </div>
        <label className="field">
          <span className="field-label">賽季</span>
          <select className="select" value={form.seasonId ?? ''} onChange={(e) => set('seasonId', e.target.value ? Number(e.target.value) : null)}>
            <option value="">不計入賽季</option>
            {config.seasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">開賽時間</span>
          <input className="input" type="datetime-local" value={form.startsAt} required onChange={(e) => set('startsAt', e.target.value)} />
        </label>
        <div className="cluster">
          <label className="field">
            <span className="field-label">名額</span>
            <span className="field-hint">減少名額時，超出的正取會依報名順序轉為候補。</span>
            <input className="input num" type="number" min={2} max={256} value={form.capacity} required onChange={(e) => set('capacity', Number(e.target.value))} />
          </label>
          <label className="field">
            <span className="field-label">報名費（元）</span>
            <input className="input num" type="number" min={0} value={form.entryFee} required onChange={(e) => set('entryFee', Number(e.target.value))} />
          </label>
        </div>

        <fieldset className="form-grid" disabled={formatLocked}>
          <legend className="field-label">賽制{formatLocked && '（已產生賽程，無法修改）'}</legend>
          <div className="cluster">
            <label className="field">
              <span className="field-label">類型</span>
              <select
                className="select"
                value={form.format}
                onChange={(e) => {
                  const format = e.target.value as EventFormat;
                  setForm({
                    ...form,
                    format,
                    formatOptions: format === 'single_elimination' ? form.formatOptions : { ...form.formatOptions, maxEntries: 1 },
                  });
                }}
              >
                {EVENT_FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {FORMAT_LABELS[f]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">先得幾分獲勝</span>
              <input
                className="input num"
                type="number"
                min={1}
                max={20}
                value={form.formatOptions.pointsToWin}
                required
                onChange={(e) => setOpt('pointsToWin', Number(e.target.value))}
              />
            </label>
            {form.format === 'swiss' && (
              <label className="field">
                <span className="field-label">輪數</span>
                <input
                  className="input num"
                  type="number"
                  min={1}
                  max={12}
                  value={form.formatOptions.swissRounds}
                  required
                  onChange={(e) => setOpt('swissRounds', Number(e.target.value))}
                />
              </label>
            )}
          </div>
          <div className="cluster">
            <label className="field">
              <span className="field-label">取前幾名</span>
              <span className="field-hint">只有前幾名記錄名次與積分，留空表示全部排名。淘汰賽同輪敗者在這個名次內會加打排位賽。</span>
              <input
                className="input num"
                type="number"
                min={1}
                max={64}
                placeholder="全部"
                value={form.formatOptions.placings ?? ''}
                onChange={(e) => setOpt('placings', optionalNumber(e.target.value))}
              />
            </label>
            {form.format !== 'single_elimination' && (
              <label className="field">
                <span className="field-label">決賽圈人數</span>
                <span className="field-hint">打完後依戰績取前幾名打單淘汰，前段種子首輪輪空。留空表示不打決賽圈。</span>
                <input
                  className="input num"
                  type="number"
                  min={2}
                  max={64}
                  placeholder="不打"
                  value={form.formatOptions.playoffSize ?? ''}
                  onChange={(e) => setOpt('playoffSize', optionalNumber(e.target.value))}
                />
              </label>
            )}
          </div>
          {form.format === 'single_elimination' && (
            <div className="cluster">
              <label className="field">
                <span className="field-label">首輪配對</span>
                <select className="select" value={form.formatOptions.seeding} onChange={(e) => setOpt('seeding', e.target.value as FormatOptions['seeding'])}>
                  <option value="random">隨機</option>
                  <option value="registration">依報名順序</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">買命：每人最多報名幾次</span>
                <span className="field-hint">
                  1 表示不開放。2 以上時同一人可以重複報名，每次報名各占一個籤位、各付一次報名費；首輪不會抽到自己，積分只計最好的名次。
                </span>
                <input
                  className="input num"
                  type="number"
                  min={1}
                  max={10}
                  value={form.formatOptions.maxEntries}
                  required
                  onChange={(e) => setOpt('maxEntries', Number(e.target.value))}
                />
              </label>
            </div>
          )}
          {(form.format === 'single_elimination' || form.formatOptions.playoffSize !== null) && (
            <label className="check">
              <input
                type="checkbox"
                checked={thirdForced || form.formatOptions.thirdPlaceMatch}
                disabled={thirdForced}
                onChange={(e) => setOpt('thirdPlaceMatch', e.target.checked)}
              />
              進行季軍賽{thirdForced && '（取前 3 名以上時一定會打）'}
            </label>
          )}
        </fieldset>

        <div className="cluster">
          <label className="field">
            <span className="field-label">開放報名時間</span>
            <span className="field-hint">留空表示開放後立即可報名。</span>
            <input className="input" type="datetime-local" value={form.registrationOpensAt} onChange={(e) => set('registrationOpensAt', e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">截止報名時間</span>
            <span className="field-hint">留空表示到開始報到為止。</span>
            <input className="input" type="datetime-local" value={form.registrationClosesAt} onChange={(e) => set('registrationClosesAt', e.target.value)} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={form.publicRoster} onChange={(e) => set('publicRoster', e.target.checked)} />
          公開報名名單
        </label>
        <div className={`field ${styles.wide}`}>
          <span className="field-label">獎項</span>
          <span className="field-hint">前四名為冠軍、亞軍、季軍、殿軍，之後為第五名、第六名。刪掉中間一列後，後面的名次會往前補。</span>
          <ul className={styles.prizeList}>
            <li className={styles.prizeHead}>
              <span>獎項</span>
              <span>獎品</span>
              <span />
            </li>
            {form.prizes.map((prize, index) => (
              <li key={index}>
                <span className={styles.prizeRank}>{prizePlace(index)}</span>
                <label className="field">
                  <input
                    className="input"
                    value={prize.name}
                    maxLength={80}
                    placeholder="新品陀螺"
                    aria-label={`${prizePlace(index)}的獎品`}
                    onChange={(e) =>
                      set(
                        'prizes',
                        form.prizes.map((row, i) => (i === index ? { name: e.target.value } : row)),
                      )
                    }
                  />
                </label>
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => set('prizes', form.prizes.filter((_, i) => i !== index))}
                >
                  刪除
                </button>
              </li>
            ))}
          </ul>
          {form.prizes.length < 20 && (
            <button type="button" className="btn-link" onClick={() => set('prizes', [...form.prizes, emptyPrize()])}>
              加一個獎項
            </button>
          )}
        </div>
        <label className="field">
          <span className="field-label">說明</span>
          <textarea className="textarea" rows={4} maxLength={2000} value={form.description} onChange={(e) => set('description', e.target.value)} />
        </label>
        <div className="cluster">
          <button type="submit" className="btn" disabled={save.pending}>
            {savedAlready ? '儲存變更' : '建立賽事'}
          </button>
          <Link to={id ? `/admin/events/${id}` : createdId !== null ? `/admin/events/${createdId}` : '/admin'}>不儲存離開</Link>
        </div>
        {createdId !== null && save.error && <p className="field-hint">賽事已建立，這次圖片沒有上傳。可以再選一次後按儲存變更。</p>}
        {save.error && <ErrorNote message={save.error} />}
      </form>
    </div>
  );
}
