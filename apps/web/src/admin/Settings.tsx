import type { Season, Venue } from '@funplanet/shared';
import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { api, patch, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import { dateKey } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './admin.module.css';
import { RankZeroSetting } from './RankZeroSetting';

const TABS = [
  { to: 'notice', label: '公告' },
  { to: 'seasons', label: '賽季' },
  { to: 'venues', label: '場地' },
] as const;

export function Settings() {
  return (
    <div className="page-wide">
      <h1 className="page-title">設定</h1>
      <nav className="tabs" aria-label="設定">
        {TABS.map((tab) => (
          <NavLink key={tab.to} to={tab.to} className="tab" end>
            {tab.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}

interface PointsBand {
  maxParticipants: number | null;
  table: number[];
}

type StaffSeason = Season & { pointsRule: { bands: PointsBand[] } };

interface BandForm {
  max: string;
  table: string;
}

interface SeasonForm {
  name: string;
  startsOn: string;
  endsOn: string;
  individual: number;
  team: number;
  bands: BandForm[];
}

const defaultBands: BandForm[] = [
  { max: '20', table: '3, 1' },
  { max: '40', table: '5, 3, 2' },
  { max: '', table: '10, 5, 3' },
];

const toForm = (s: StaffSeason): SeasonForm => ({
  name: s.name,
  startsOn: dateKey(s.startsAt),
  endsOn: dateKey(s.endsAt),
  individual: s.qualifiers.individual,
  team: s.qualifiers.team,
  bands: s.pointsRule.bands.map((b) => ({ max: b.maxParticipants === null ? '' : String(b.maxParticipants), table: b.table.join(', ') })),
});

const parseList = (text: string) =>
  text
    .split(/[,，\s]+/)
    .filter(Boolean)
    .map(Number);

function SeasonImage({
  season,
  kind,
  label,
  hint,
  onChanged,
}: {
  season: StaffSeason;
  kind: 'poster' | 'ranking';
  label: string;
  hint: string;
  onChanged: (next: StaffSeason) => void;
}) {
  const url = kind === 'poster' ? season.posterUrl : season.rankingUrl;
  const upload = useAction((file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('只接受 PNG、JPG 或 WebP 圖片');
    if (file.size > 2 * 1024 * 1024) throw new Error('圖片不可超過 2MB');
    const body = new FormData();
    body.append(kind, file);
    return api<StaffSeason>(`/staff/seasons/${season.id}/${kind}`, { method: 'POST', body });
  });
  const remove = useAction(() => api<StaffSeason>(`/staff/seasons/${season.id}/${kind}`, { method: 'DELETE' }));

  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <span className="field-hint">{hint}</span>
      {url ? <img className={styles.poster} src={url} alt={`${season.name}的${label}`} /> : <p className="muted">還沒有{label}。</p>}
      <div className="cluster">
        <label className="btn btn-outline btn-small">
          {upload.pending ? '上傳中' : url ? '更換圖片' : '上傳圖片'}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="visually-hidden"
            disabled={upload.pending}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              const next = await upload.run(file);
              if (next) onChanged(next);
            }}
          />
        </label>
        {url && (
          <button
            type="button"
            className="btn-link"
            disabled={remove.pending}
            onClick={async () => {
              const next = await remove.run();
              if (next) onChanged(next);
            }}
          >
            移除圖片
          </button>
        )}
      </div>
      {(upload.error || remove.error) && <ErrorNote message={upload.error ?? remove.error ?? ''} />}
    </div>
  );
}

function SeasonEditor({
  season,
  onSaved,
  onCancel,
  onChanged,
}: {
  season: StaffSeason | null;
  onSaved: () => void;
  onCancel?: () => void;
  onChanged?: (next: StaffSeason) => void;
}) {
  const [form, setForm] = useState<SeasonForm>(() =>
    season ? toForm(season) : { name: '', startsOn: '', endsOn: '', individual: 6, team: 4, bands: defaultBands },
  );
  const save = useAction(() => {
    const body = {
      name: form.name,
      startsAt: new Date(`${form.startsOn}T00:00:00+08:00`).toISOString(),
      endsAt: new Date(`${form.endsOn}T23:59:59+08:00`).toISOString(),
      qualifiers: { individual: form.individual, team: form.team },
      pointsRule: {
        bands: form.bands.map((b) => ({
          maxParticipants: b.max.trim() === '' ? null : Number(b.max),
          table: parseList(b.table),
        })),
      },
    };
    return season ? patch(`/staff/seasons/${season.id}`, body) : post('/staff/seasons', body);
  });
  const badList = form.bands.some((b) => {
    const table = parseList(b.table);
    const max = b.max.trim() === '' ? null : Number(b.max);
    return table.length === 0 || table.some((n) => !Number.isInteger(n) || n < 0) || (max !== null && (!Number.isInteger(max) || max < 1));
  });
  const previewSizes = [16, 32, 48];
  const preview = previewSizes.map((size) => {
    const band = [...form.bands]
      .map((b) => ({ max: b.max.trim() === '' ? Infinity : Number(b.max), table: parseList(b.table) }))
      .filter((b) => b.table.length > 0 && !Number.isNaN(b.max))
      .sort((a, b) => a.max - b.max)
      .find((b) => size <= b.max);
    const labels = ['冠軍', '亞軍', '季軍', '第4'];
    const awards = (band?.table ?? []).map((pts, i) => (pts > 0 ? `${labels[i] ?? `第${i + 1}`} ${pts}` : null)).filter(Boolean);
    return `${size} 人　${awards.join('　') || '無名次分'}`;
  });

  return (
    <form
      className="form-grid"
      onSubmit={async (e) => {
        e.preventDefault();
        if (badList) return;
        if (await save.run()) onSaved();
      }}
    >
      <label className="field">
        <span className="field-label">賽季名稱</span>
        <input className="input" value={form.name} maxLength={30} required onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </label>
      <div className="cluster">
        <label className="field">
          <span className="field-label">開始日期</span>
          <input className="input" type="date" value={form.startsOn} required onChange={(e) => setForm({ ...form, startsOn: e.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">結束日期</span>
          <input className="input" type="date" value={form.endsOn} required onChange={(e) => setForm({ ...form, endsOn: e.target.value })} />
        </label>
      </div>
      {season ? (
        <div className={styles.pair}>
          <SeasonImage
            season={season}
            kind="poster"
            label="活動圖"
            hint="顯示在前台「活動」頁。PNG、JPG 或 WebP，2MB 以內。"
            onChanged={(next) => onChanged?.(next)}
          />
          <SeasonImage
            season={season}
            kind="ranking"
            label="排名圖"
            hint="顯示在前台「排名」頁最上方，個人與戰隊排名共用。PNG、JPG 或 WebP，2MB 以內。"
            onChanged={(next) => onChanged?.(next)}
          />
        </div>
      ) : (
        <p className="field-hint">建立賽季後可以上傳活動圖與排名圖。</p>
      )}

      {season && <RankZeroSetting key={season.id} seasonId={season.id} />}

      <fieldset className="form-grid">
        <legend className="field-label">季後賽晉級名額（0 表示不開放）</legend>
        <label className="field">
          <span className="field-hint">個人</span>
          <input
            className="input num"
            type="number"
            min={0}
            max={64}
            value={form.individual}
            onChange={(e) => setForm({ ...form, individual: Number(e.target.value) })}
          />
        </label>
        <label className="field">
          <span className="field-hint">戰隊</span>
          <input className="input num" type="number" min={0} max={64} value={form.team} onChange={(e) => setForm({ ...form, team: Number(e.target.value) })} />
        </label>
      </fieldset>

      <fieldset className="form-grid">
        <legend className="field-label">積分規則</legend>
        <p className="field-hint">依完賽人數套用對應檔。人數上限含該人數；最後一檔上限留空代表「以上」。</p>
        {form.bands.map((band, i) => (
          <div key={i} className="cluster">
            <label className="field">
              <span className="field-hint">{i === form.bands.length - 1 && band.max === '' ? '人數上限（留空＝以上）' : '人數上限'}</span>
              <input
                className="input num"
                inputMode="numeric"
                placeholder="以上"
                value={band.max}
                onChange={(e) => setForm({ ...form, bands: form.bands.map((b, j) => (j === i ? { ...b, max: e.target.value } : b)) })}
              />
            </label>
            <label className="field" style={{ flex: '1 1 12rem' }}>
              <span className="field-hint">名次積分，冠軍在最前，逗號分隔</span>
              <input
                className="input num"
                value={band.table}
                required
                onChange={(e) => setForm({ ...form, bands: form.bands.map((b, j) => (j === i ? { ...b, table: e.target.value } : b)) })}
              />
            </label>
            {form.bands.length > 1 && (
              <button
                type="button"
                className="btn-link"
                onClick={() => setForm({ ...form, bands: form.bands.filter((_, j) => j !== i) })}
              >
                刪除這檔
              </button>
            )}
          </div>
        ))}
        {form.bands.length < 8 && (
          <button type="button" className="btn-link" onClick={() => setForm({ ...form, bands: [...form.bands, { max: '', table: '3' }] })}>
            加一檔
          </button>
        )}
        {badList && <p className="field-hint">人數上限與積分都只能填 0 以上的整數；上限留空代表以上。</p>}
        <p className="field-hint">{preview.join('；')}</p>
        <p className="field-hint">
          修改只影響之後結束的賽事。已結算的場若要補扣，請到 <Link to="/admin/points">積分</Link> 手動調整。
        </p>
      </fieldset>

      <div className="cluster">
        <button type="submit" className="btn" disabled={save.pending || badList}>
          {season ? '儲存賽季' : '建立賽季'}
        </button>
        {onCancel && (
          <button type="button" className="btn-link" onClick={onCancel}>
            不儲存
          </button>
        )}
      </div>
      {save.error && <ErrorNote message={save.error} />}
    </form>
  );
}

function VenueRow({ venue, sort, onSaved }: { venue: Venue; sort: number; onSaved: (list: Venue[]) => void }) {
  const [form, setForm] = useState({ name: venue.name, address: venue.address });
  const save = useAction(() => put<Venue[]>(`/staff/venues/${venue.id}`, { ...form, sort }));
  const dirty = form.name !== venue.name || form.address !== venue.address;
  return (
    <form
      className={styles.toolbar}
      onSubmit={async (e) => {
        e.preventDefault();
        const list = await save.run();
        if (list) onSaved(list);
      }}
    >
      <label className="field">
        <span className="field-hint">名稱</span>
        <input className="input" value={form.name} maxLength={20} required onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </label>
      <label className="field" style={{ flex: '1 1 16rem' }}>
        <span className="field-hint">地址</span>
        <input className="input" value={form.address} maxLength={120} onChange={(e) => setForm({ ...form, address: e.target.value })} />
      </label>
      <button type="submit" className="btn btn-outline btn-small" disabled={!dirty || save.pending}>
        儲存
      </button>
      {save.error && <ErrorNote message={save.error} />}
    </form>
  );
}

export function SeasonSettings() {
  const { config } = useApp();
  const seasons = useResource<StaffSeason[]>('/staff/seasons');
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [changed, setChanged] = useState(false);

  return (
    <>
      {changed && <p className="notice">已儲存。重新整理頁面後，前台的賽季選項會更新。</p>}
      <section className="section">
        <div className="cluster">
          <h2 className="section-title">賽季</h2>
          {editing === null && (
            <button type="button" className="btn btn-outline btn-small" onClick={() => setEditing('new')}>
              建立新賽季
            </button>
          )}
        </div>
        {editing === 'new' && (
          <SeasonEditor
            season={null}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              setChanged(true);
              void seasons.reload();
            }}
          />
        )}
        {seasons.loading && !seasons.data && <Loading />}
        {seasons.error && <ErrorNote message={seasons.error} onRetry={seasons.reload} />}
        <ul>
          {seasons.data?.map((s) => (
            <li key={s.id} style={{ padding: 'var(--space-3) 0', borderBottom: '1px solid var(--line)' }}>
              {editing === s.id ? (
                <SeasonEditor
                  season={s}
                  onCancel={() => setEditing(null)}
                  onChanged={(next) => {
                    seasons.setData((seasons.data ?? []).map((row) => (row.id === next.id ? next : row)));
                    setChanged(true);
                  }}
                  onSaved={() => {
                    setEditing(null);
                    setChanged(true);
                    void seasons.reload();
                  }}
                />
              ) : (
                <div className="cluster">
                  <strong>{s.name}</strong>
                  <span className="num muted">
                    {dateKey(s.startsAt)} 至 {dateKey(s.endsAt)}
                  </span>
                  {s.id === config.currentSeasonId && <span>目前賽季</span>}
                  {editing === null && (
                    <button type="button" className="btn-link" onClick={() => setEditing(s.id)}>
                      編輯
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

export function VenueSettings() {
  const { config } = useApp();
  const [venues, setVenues] = useState<Venue[]>(config.venues);
  const [changed, setChanged] = useState(false);

  return (
    <>
      {changed && <p className="notice">已儲存。重新整理頁面後，前台與表單中的場地會更新。</p>}
      <section className="section">
        <h2 className="section-title">場地</h2>
        <p className="page-lede">名稱與地址會顯示在賽事頁</p>
        {venues.map((v, i) => (
          <VenueRow
            key={`${v.id}-${v.name}-${v.address}`}
            venue={v}
            sort={i}
            onSaved={(list) => {
              setVenues(list);
              setChanged(true);
            }}
          />
        ))}
      </section>
    </>
  );
}
