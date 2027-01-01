import { RANKING_SLOTS, type RankingSlot, type Season, type Venue } from '@funplanet/shared';
import { useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { api, patch, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import { dateKey } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { imageFallback, thumbnailUrl } from '../lib/thumbnail';
import styles from './admin.module.css';
import { TeamScoringLimit, TEAM_SCORING_HINT } from './TeamScoringLimit';
import { RankZeroSetting } from './RankZeroSetting';

const TABS = [
  { to: 'notice', label: '公告' },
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

type StaffSeason = Season;

interface SeasonForm {
  name: string;
  titleShortName: string;
  startsOn: string;
  endsOn: string;
  individual: number;
  team: number;
  teamScoringLimit: string;
  openForEvents: boolean;
}

const toForm = (s: StaffSeason): SeasonForm => ({
  name: s.name,
  titleShortName: s.titleShortName ?? '',
  startsOn: dateKey(s.startsAt),
  endsOn: dateKey(s.endsAt),
  individual: s.qualifiers.individual,
  team: s.qualifiers.team,
  teamScoringLimit: s.teamScoringLimit?.toString() ?? '',
  openForEvents: s.openForEvents,
});

function SeasonImage({
  season,
  kind,
  slot,
  label,
  hint,
  onChanged,
}: {
  season: StaffSeason;
  kind: 'poster' | 'ranking';
  /** 排名圖要指定是哪個排名選項 */
  slot?: RankingSlot;
  label: string;
  hint?: string;
  onChanged: (next: StaffSeason) => void;
}) {
  const url = kind === 'poster' ? season.posterUrl : slot ? (season.rankingBanners[slot] ?? null) : null;
  const endpoint = `/staff/seasons/${season.id}/${kind}${kind === 'ranking' && slot ? `/${slot}` : ''}`;
  const upload = useAction((file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('只接受 PNG、JPG 或 WebP 圖片');
    if (file.size > 2 * 1024 * 1024) throw new Error('圖片不可超過 2MB');
    const body = new FormData();
    body.append(kind, file);
    return api<StaffSeason>(endpoint, { method: 'POST', body });
  });
  const remove = useAction(() => api<StaffSeason>(endpoint, { method: 'DELETE' }));

  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {hint && <span className="field-hint">{hint}</span>}
      {url ? <img className={styles.poster} src={thumbnailUrl(url)} onError={imageFallback(thumbnailUrl(url), url)} alt={`${season.name}的${label}`} /> : <p className="muted">還沒有{kind === 'ranking' ? '排名圖' : label}。</p>}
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
            className="btn btn-outline btn-small"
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
    season ? toForm(season) : { name: '', titleShortName: '', startsOn: '', endsOn: '', individual: 6, team: 4, teamScoringLimit: '', openForEvents: true },
  );
  const save = useAction(() => {
    const body = {
      name: form.name,
      titleShortName: form.titleShortName.trim() || null,
      startsAt: new Date(`${form.startsOn}T00:00:00+08:00`).toISOString(),
      endsAt: new Date(`${form.endsOn}T23:59:59+08:00`).toISOString(),
      qualifiers: { individual: form.individual, team: form.team },
      teamScoringLimit: form.teamScoringLimit === '' ? null : Number(form.teamScoringLimit),
      openForEvents: form.openForEvents,
    };
    return season ? patch(`/staff/seasons/${season.id}`, body) : post('/staff/seasons', body);
  });

  return (
    <form
      className="form-grid"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await save.run()) onSaved();
      }}
    >
      <label className="field">
        <span className="field-label">賽季名稱</span>
        <input className="input" value={form.name} maxLength={30} required onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </label>
      <label className="field">
        <span className="field-label">稱號簡稱（選填）</span>
        <input
          className="input"
          value={form.titleShortName}
          maxLength={12}
          placeholder={form.name || '例如：榮譽戰Ⅱ'}
          onChange={(e) => setForm({ ...form, titleShortName: e.target.value })}
        />
        <span className="field-hint">
          賽季稱號的名稱，例如「{form.titleShortName.trim() || form.name || '榮譽戰Ⅱ'} Lv.5」「{form.titleShortName.trim() || form.name || '榮譽戰Ⅱ'} 冠軍」。沒填就用賽季名稱；建議 6 個字以內，排名上比較不會斷行。
        </span>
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
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={form.openForEvents} onChange={(e) => setForm({ ...form, openForEvents: e.target.checked })} />
          開放賽事選擇這個賽季
        </label>
        <span className="field-hint">賽季結束後取消勾選，建立或修改賽事時就選不到這個賽季；已經歸在這個賽季的賽事與積分不受影響。</span>
      </div>
      {season ? (
        <div className={styles.pair}>
          <SeasonImage
            season={season}
            kind="poster"
            label="活動圖"
            hint="賽季活動圖存檔；前台公告請至「公告」設定。PNG、JPG 或 WebP，2MB 以內。"
            onChanged={(next) => onChanged?.(next)}
          />
        </div>
      ) : null}
      {season ? (
        <fieldset className="form-grid">
          <legend className="field-label">排名圖</legend>
          <p className="field-hint">顯示在前台「排名」頁最上方，每個選項各自一張；沒上傳的選項不顯示圖片。PNG、JPG 或 WebP，2MB 以內。</p>
          <div className={styles.bannerGrid}>
            {RANKING_SLOTS.map(({ slot, label }) => (
              <SeasonImage key={slot} season={season} kind="ranking" slot={slot} label={label} onChanged={(next) => onChanged?.(next)} />
            ))}
          </div>
        </fieldset>
      ) : (
        <p className="field-hint">建立賽季後可以上傳活動圖與排名圖。</p>
      )}

      {season && <RankZeroSetting key={season.id} seasonId={season.id} />}

      <fieldset className="form-grid">
        <legend className="field-label">戰隊積分</legend>
        <TeamScoringLimit value={form.teamScoringLimit} onChange={(teamScoringLimit) => setForm({ ...form, teamScoringLimit })} />
        <p className="field-hint">{TEAM_SCORING_HINT}</p>
      </fieldset>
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

      <div className="cluster">
        <button type="submit" className="btn" disabled={save.pending}>
          {season ? '儲存賽季' : '建立賽季'}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-outline" onClick={onCancel}>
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
  const { config, reloadConfig } = useApp();
  const seasons = useResource<StaffSeason[]>('/staff/seasons');
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [changed, setChanged] = useState(false);
  const onSaved = () => {
    setEditing(null);
    setChanged(true);
    void seasons.reload();
    void reloadConfig();
  };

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
            onSaved={onSaved}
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
                  onSaved={onSaved}
                />
              ) : (
                <div className="cluster">
                  <strong>{s.name}</strong>
                  <span className="num muted">
                    {dateKey(s.startsAt)} 至 {dateKey(s.endsAt)}
                  </span>
                  {s.id === config.currentSeasonId && <span>目前賽季</span>}
                  {s.teamScoringLimit && <span className="muted">每隊計前 {s.teamScoringLimit} 人</span>}
                  {!s.openForEvents && <span className="muted">已關閉，賽事不能選</span>}
                  {editing === null && (
                    <button type="button" className="btn btn-outline btn-small" onClick={() => setEditing(s.id)}>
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
