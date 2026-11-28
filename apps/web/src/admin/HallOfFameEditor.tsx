import {
  HALL_OF_FAME_KIND_LABELS,
  HALL_OF_FAME_KINDS,
  HALL_OF_FAME_MAJOR_EVENT_SIZE,
  HALL_OF_FAME_PLACEMENT_LABELS,
  type EventSummary,
  type HallOfFameCategory,
  type HallOfFameEntryInput,
  type HallOfFameFrameConfig,
  type HallOfFameKind,
  type HallOfFamePlacement,
  type HallOfFamePlacing,
  type HallOfFamePrefill,
  type HallOfFameStaffEntry,
  type Season,
} from '@funplanet/shared';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { HallOfFamePhoto } from '../components/HallOfFamePhoto';
import { ErrorNote, Loading } from '../components/marks';
import { api, del, post, put } from '../lib/api';
import { dateKey } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { checkUpload, imageForm, MAX_UPLOAD_MB } from './HallOfFame';
import styles from './HallOfFame.module.css';

const PLACEMENTS: HallOfFamePlacement[] = [1, 2, 3];

interface Person { userId: number | null; name: string }
interface Row { key: number; placement: HallOfFamePlacement; teamId: number | null; teamName: string; people: Person[] }
interface Form {
  category: HallOfFameCategory;
  kind: HallOfFameKind;
  title: string;
  achievedOn: string;
  seasonId: number | null;
  eventId: number | null;
  frameId: string | null;
  description: string;
  published: boolean;
  rows: Row[];
}
type Player = { id: number; displayName: string; memberNo: string };
type Team = { id: number; name: string; active: boolean };

let nextKey = 1;
const toRows = (placings: HallOfFamePlacing[]): Row[] => placings.map((placing) => ({
  key: nextKey++,
  placement: placing.placement,
  teamId: placing.team?.id ?? null,
  teamName: placing.team?.name ?? '',
  people: placing.people.map((person) => ({ userId: person.userId, name: person.name })),
}));

function fromEntry(entry: HallOfFameStaffEntry | undefined): Form {
  return {
    category: entry?.category ?? 'individual',
    kind: entry?.kind ?? 'major_event',
    title: entry?.title ?? '',
    achievedOn: entry?.achievedOn ?? dateKey(),
    seasonId: entry?.season?.id ?? null,
    eventId: entry?.event?.id ?? null,
    frameId: entry?.frameId ?? null,
    description: entry?.description ?? '',
    published: entry?.published ?? false,
    rows: toRows(entry?.placings ?? []),
  };
}

function toInput(form: Form): HallOfFameEntryInput {
  return {
    category: form.category,
    kind: form.kind,
    title: form.title,
    achievedOn: form.achievedOn,
    eventId: form.eventId,
    seasonId: form.seasonId,
    frameId: form.frameId,
    description: form.description,
    published: form.published,
    placings: form.rows.map((row) => ({
      placement: row.placement,
      ...(form.category === 'team' ? { teamId: row.teamId, teamName: row.teamId ? undefined : row.teamName } : {}),
      people: row.people.map((person) => (person.userId ? { userId: person.userId } : { name: person.name })),
    })),
  };
}

/** 搜尋會員後選一位；也可以只填名字（非會員或帳號已刪除） */
function PersonPicker({ onPick, label }: { onPick: (person: Person) => void; label: string }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const results = useResource<Player[]>(query ? `/staff/players?q=${encodeURIComponent(query)}` : null);
  const pick = (person: Person) => {
    onPick(person);
    setSearch('');
    setQuery('');
  };
  return (
    <div className={styles.picker}>
      <div className={styles.actions}>
        <input
          className="input"
          maxLength={40}
          value={search}
          placeholder="名稱、會員編號或 Email"
          aria-label={`${label}：搜尋會員`}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); setQuery(search.trim()); }
          }}
        />
        <button className="btn btn-outline btn-small" type="button" disabled={!search.trim()} onClick={() => setQuery(search.trim())}>搜尋</button>
        <button className="btn-link" type="button" disabled={!search.trim()} onClick={() => pick({ userId: null, name: search.trim() })}>只填名字</button>
      </div>
      {results.loading && query && <Loading />}
      {results.error && <ErrorNote message={results.error} />}
      {results.data && query && (
        results.data.length === 0
          ? <p className="field-hint">找不到符合的會員，可以按「只填名字」。</p>
          : <ul className={styles.results}>{results.data.slice(0, 8).map((player) => (
            <li key={player.id}>
              <button className="btn-link" type="button" onClick={() => pick({ userId: player.id, name: player.displayName })}>
                {player.displayName}（{player.memberNo}）
              </button>
            </li>
          ))}</ul>
      )}
    </div>
  );
}

function PersonChip({ person, onRemove }: { person: Person; onRemove: () => void }) {
  return (
    <li className={styles.chip}>
      <span>{person.name}{person.userId ? '' : <small>（非會員）</small>}</span>
      <button className="btn-link" type="button" aria-label={`移除 ${person.name}`} onClick={onRemove}>移除</button>
    </li>
  );
}

function PlacingsEditor({ form, setRows, teams }: { form: Form; setRows: (rows: Row[]) => void; teams: Team[] }) {
  const update = (key: number, change: Partial<Row>) => setRows(form.rows.map((row) => (row.key === key ? { ...row, ...change } : row)));
  const remove = (key: number) => setRows(form.rows.filter((row) => row.key !== key));
  const add = (row: Omit<Row, 'key'>) => setRows([...form.rows, { ...row, key: nextKey++ }]);
  return (
    <div className={styles.placings}>
      {PLACEMENTS.map((placement) => {
        const rows = form.rows.filter((row) => row.placement === placement);
        const label = HALL_OF_FAME_PLACEMENT_LABELS[placement];
        return (
          <fieldset key={placement} className={styles.placementBox} data-placement={placement}>
            <legend>{label}{placement === 1 ? '' : '（選填）'}</legend>
            {form.category === 'individual' ? (
              <>
                {rows.length > 0 && <ul className={styles.chips}>{rows.map((row) => <PersonChip key={row.key} person={row.people[0]!} onRemove={() => remove(row.key)} />)}</ul>}
                <PersonPicker label={label} onPick={(person) => add({ placement, teamId: null, teamName: '', people: [person] })} />
              </>
            ) : (
              <>
                {rows.map((row) => (
                  <div key={row.key} className={styles.teamRow}>
                    <div className={styles.actions}>
                      <select
                        className="select"
                        aria-label={`${label}戰隊`}
                        value={row.teamId ?? ''}
                        onChange={(event) => {
                          const id = Number(event.target.value) || null;
                          update(row.key, { teamId: id, teamName: teams.find((team) => team.id === id)?.name ?? row.teamName });
                        }}
                      >
                        <option value="">（不在名單上，自填隊名）</option>
                        {teams.map((team) => <option key={team.id} value={team.id}>{team.name}{team.active ? '' : '（已停用）'}</option>)}
                      </select>
                      {!row.teamId && <input className="input" aria-label={`${label}隊名`} placeholder="隊名" maxLength={40} value={row.teamName} onChange={(event) => update(row.key, { teamName: event.target.value })} />}
                      <button className="btn-link" type="button" onClick={() => remove(row.key)}>移除這支戰隊</button>
                    </div>
                    <p className="field-hint">隊員（選填）：{row.people.length} 位</p>
                    {row.people.length > 0 && <ul className={styles.chips}>{row.people.map((person, i) => (
                      <PersonChip key={i} person={person} onRemove={() => update(row.key, { people: row.people.filter((_, j) => j !== i) })} />
                    ))}</ul>}
                    <PersonPicker label={`${label}隊員`} onPick={(person) => update(row.key, { people: [...row.people, person] })} />
                  </div>
                ))}
                <div><button className="btn btn-outline btn-small" type="button" onClick={() => add({ placement, teamId: null, teamName: '', people: [] })}>新增{label}戰隊</button></div>
              </>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}

function PhotoUpload({ entry, placement, onUpdate }: { entry: HallOfFameStaffEntry; placement: HallOfFamePlacement | null; onUpdate: (entry: HallOfFameStaffEntry, message: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const url = placement === null ? `/staff/hall-of-fame/${entry.id}/photo` : `/staff/hall-of-fame/${entry.id}/placement-photos/${placement}`;
  const current = placement === null ? entry.photoUrl : (entry.placementPhotos[placement] ?? null);
  const label = placement === null ? '主照片' : `${HALL_OF_FAME_PLACEMENT_LABELS[placement]}獨照（選填）`;
  const action = useAction(async (kind: 'upload' | 'remove') => {
    if (kind === 'remove' && !window.confirm(`確定要移除${label}嗎？`)) return;
    const next = kind === 'upload' ? await put<HallOfFameStaffEntry>(url, imageForm(checkUpload(file))) : await del<HallOfFameStaffEntry>(url);
    setFile(null);
    setInputKey((key) => key + 1);
    onUpdate(next, kind === 'upload' ? `${label}已更新` : `${label}已移除`);
  });
  return (
    <div className={styles.photoBox}>
      <h3>{label}</h3>
      <div className={placement === null ? styles.mainPreview : styles.smallPreview}>
        {placement === null
          ? <HallOfFamePhoto photoUrl={current} frame={entry.frame} alt={`${entry.title} 主照片`} />
          : current ? <img src={current} alt={label} /> : <span className="muted">尚未上傳</span>}
      </div>
      <fieldset className={styles.fields} disabled={action.pending}>
        <input key={inputKey} type="file" accept="image/png,image/jpeg,image/webp" aria-label={`選擇${label}`} onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        <div className={styles.actions}>
          <button className="btn btn-small" type="button" disabled={!file} onClick={() => void action.run('upload')}>{action.pending ? '上傳中…' : '上傳'}</button>
          {current && <button className="btn-link" type="button" onClick={() => void action.run('remove')}>移除</button>}
        </div>
      </fieldset>
      {action.error && <ErrorNote message={action.error} />}
    </div>
  );
}

function Editor({ entry, frames, teams, seasons }: { entry?: HallOfFameStaffEntry; frames: HallOfFameFrameConfig[]; teams: Team[]; seasons: Season[] }) {
  const navigate = useNavigate();
  const [saved, setSaved] = useState(entry);
  const [form, setForm] = useState<Form>(() => fromEntry(entry));
  const [notice, setNotice] = useState('');
  const [participants, setParticipants] = useState<number | null>(null);
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((current) => ({ ...current, [key]: value }));
  const eventsInSeason = useResource<EventSummary[]>(form.seasonId ? `/staff/events?season=${form.seasonId}` : null);
  const finished = (eventsInSeason.data ?? []).filter((event) => event.state === 'finished');

  const save = useAction(async () => {
    const input = toInput(form);
    const result = saved ? await put<HallOfFameStaffEntry>(`/staff/hall-of-fame/${saved.id}`, input) : await post<HallOfFameStaffEntry>('/staff/hall-of-fame', input);
    if (!saved) {
      navigate(`/admin/hall-of-fame/${result.id}`, { replace: true, state: { created: true } });
      return;
    }
    setSaved(result);
    setForm(fromEntry(result));
    setNotice(result.published ? '已儲存，前台可以看到這個項目' : '已儲存為草稿');
  });

  const prefill = useAction(async () => {
    const source = form.eventId ? `eventId=${form.eventId}` : form.seasonId ? `seasonId=${form.seasonId}` : null;
    if (!source) throw new Error('請先選擇賽季或賽事');
    if (form.rows.length && !window.confirm('帶入會取代目前填寫的名次，確定嗎？')) return;
    const data = await api<HallOfFamePrefill>(`/staff/hall-of-fame-prefill?category=${form.category}&${source}`);
    if (data.placings.length === 0) throw new Error('這裡還沒有可以帶入的名次');
    // 只選賽季帶入時，收錄原因改為賽季積分第一
    setForm((current) => ({
      ...current,
      kind: current.eventId ? current.kind : 'season_champion',
      title: current.title.trim() ? current.title : data.title,
      achievedOn: data.achievedOn,
      rows: toRows(data.placings),
    }));
    setParticipants(data.participants);
    setNotice('已帶入前三名，請確認後儲存');
  });

  const remove = useAction(async () => {
    if (!saved || !window.confirm(`確定要刪除「${saved.title}」嗎？照片會一併刪除，無法復原。`)) return;
    await del(`/staff/hall-of-fame/${saved.id}`);
    navigate('/admin/hall-of-fame', { replace: true });
  });

  const onPhoto = (next: HallOfFameStaffEntry, message: string) => {
    setSaved(next);
    setNotice(message);
  };
  const small = participants !== null && participants < HALL_OF_FAME_MAJOR_EVENT_SIZE && form.kind === 'major_event';
  const switchCategory = (category: HallOfFameCategory) => {
    if (category === form.category) return;
    if (form.rows.length && !window.confirm('切換類別會清除已填寫的名次，確定嗎？')) return;
    setForm((current) => ({ ...current, category, rows: [] }));
  };

  return (
    <div className={`page ${styles.editor}`}>
      <h1 className="page-title">名人堂</h1>
      <p><Link className="btn-link" to="/admin/hall-of-fame">← 回到列表</Link></p>
      <form className={styles.panel} onSubmit={(event) => { event.preventDefault(); void save.run(); }}>
        <h2>{saved ? '編輯項目' : '新增項目'}</h2>
        <fieldset className={styles.fields} disabled={save.pending}>
          <fieldset className={styles.inline}>
            <legend className="field-label">類別</legend>
            {(['individual', 'team'] as const).map((category) => (
              <label key={category}>
                <input type="radio" name="category" checked={form.category === category} onChange={() => switchCategory(category)} />
                {category === 'individual' ? '個人' : '戰隊（積分戰隊）'}
              </label>
            ))}
          </fieldset>
          <label className="field">
            <span className="field-label">收錄原因</span>
            <select className="select" value={form.kind} onChange={(event) => set('kind', event.target.value as HallOfFameKind)}>
              {HALL_OF_FAME_KINDS.map((kind) => <option key={kind} value={kind}>{HALL_OF_FAME_KIND_LABELS[kind]}</option>)}
            </select>
          </label>

          <div className={styles.source}>
            <label className="field">
              <span className="field-label">賽季</span>
              <select className="select" value={form.seasonId ?? ''} onChange={(event) => setForm((current) => ({ ...current, seasonId: Number(event.target.value) || null, eventId: null }))}>
                <option value="">（不指定）</option>
                {seasons.map((season) => <option key={season.id} value={season.id}>{season.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">賽事（選填）</span>
              <select className="select" value={form.eventId ?? ''} disabled={!form.seasonId} onChange={(event) => set('eventId', Number(event.target.value) || null)}>
                <option value="">{form.seasonId ? '（不指定，整個賽季）' : '請先選賽季'}</option>
                {finished.map((event) => <option key={event.id} value={event.id}>{event.name}（{dateKey(event.startsAt)}，{event.confirmed} 人）</option>)}
                {form.eventId && !finished.some((event) => event.id === form.eventId) && <option value={form.eventId}>{saved?.event?.name ?? `賽事 #${form.eventId}`}</option>}
              </select>
            </label>
            <div className={styles.actions}>
              <button className="btn btn-outline" type="button" disabled={prefill.pending || !form.seasonId} onClick={() => void prefill.run()}>
                {prefill.pending ? '帶入中…' : form.eventId ? '從賽事帶入前三名' : '從賽季排名帶入'}
              </button>
            </div>
            <p className="field-hint">選賽事時帶入該場的前三名；只選賽季時，個人帶入積分第一、戰隊帶入戰隊積分前三名。帶入後仍可修改。</p>
            {prefill.error && <ErrorNote message={prefill.error} />}
            {participants !== null && <p className={small ? styles.warn : 'field-hint'}>這場共 {participants} 位選手參賽{small ? `，未達建議的 ${HALL_OF_FAME_MAJOR_EVENT_SIZE} 人。仍可收錄。` : '。'}</p>}
          </div>

          <label className="field">
            <span className="field-label">標題</span>
            <input className="input" required maxLength={60} value={form.title} placeholder="例：2026 夏季盃 64 強大賽" onChange={(event) => set('title', event.target.value)} />
            <span className="field-hint">前台網格顯示標題與冠軍名稱。</span>
          </label>
          <label className="field">
            <span className="field-label">日期</span>
            <input className="input" type="date" required value={form.achievedOn} onChange={(event) => set('achievedOn', event.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">說明（選填）</span>
            <textarea className="textarea" maxLength={500} rows={3} value={form.description} onChange={(event) => set('description', event.target.value)} />
          </label>
          {frames.length > 1 && (
            <label className="field">
              <span className="field-label">外框</span>
              <select className="select" value={form.frameId ?? ''} onChange={(event) => set('frameId', event.target.value || null)}>
                <option value="">預設外框</option>
                {frames.map((frame) => <option key={frame.id} value={frame.id}>{frame.name}</option>)}
              </select>
            </label>
          )}

          <h3>名次</h3>
          <PlacingsEditor form={form} teams={teams} setRows={(rows) => set('rows', rows)} />

          <label className={styles.publish}>
            <input type="checkbox" checked={form.published} onChange={(event) => set('published', event.target.checked)} />
            公開在前台{!saved?.photoUrl && <small>（需要先上傳主照片）</small>}
          </label>
          <div className={styles.actions}>
            <button className="btn" type="submit">{save.pending ? '儲存中…' : saved ? '儲存' : '建立並上傳照片'}</button>
            {saved && <button className="btn-link btn-link-danger" type="button" disabled={remove.pending} onClick={() => void remove.run()}>刪除項目</button>}
          </div>
        </fieldset>
        <p role="status">{notice}</p>
        {save.error && <ErrorNote message={save.error} />}
        {remove.error && <ErrorNote message={remove.error} />}
      </form>

      {saved ? (
        <section className={styles.panel} aria-label="照片">
          <h2>照片</h2>
          <p className="field-hint">PNG、JPG 或 WebP，不超過 {MAX_UPLOAD_MB}MB，短邊至少 400 像素。系統會以中央為準裁成正方形，請上傳主體置中的照片。照片裡有一人或三人都可以。</p>
          <div className={styles.photos}>
            <PhotoUpload entry={saved} placement={null} onUpdate={onPhoto} />
            {PLACEMENTS.filter((placement) => saved.placings.some((placing) => placing.placement === placement)).map((placement) => (
              <PhotoUpload key={placement} entry={saved} placement={placement} onUpdate={onPhoto} />
            ))}
          </div>
          <p className="field-hint">名次獨照會在前台詳情頁顯示在該名次旁邊；儲存名次後才能上傳。</p>
        </section>
      ) : (
        <p className="field-hint">建立後即可上傳照片。</p>
      )}
    </div>
  );
}

export function HallOfFameEditor() {
  const { id } = useParams();
  const isNew = id === undefined;
  const entry = useResource<HallOfFameStaffEntry>(isNew ? null : `/staff/hall-of-fame/${id}`);
  const frames = useResource<HallOfFameFrameConfig[]>('/staff/hall-of-fame-frames');
  const teams = useResource<Team[]>('/staff/teams');
  const seasons = useResource<Season[]>('/staff/seasons');
  const resources = [entry, frames, teams, seasons];
  const failed = resources.find((resource) => resource.error);
  if (failed) return <div className="page"><ErrorNote message={failed.error!} onRetry={failed.reload} /></div>;
  if ((!isNew && !entry.data) || !frames.data || !teams.data || !seasons.data) return <div className="page"><Loading /></div>;
  return <Editor key={id ?? 'new'} entry={entry.data} frames={frames.data} teams={teams.data} seasons={seasons.data} />;
}
