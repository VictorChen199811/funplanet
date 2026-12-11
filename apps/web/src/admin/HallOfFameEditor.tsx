import {
  HALL_OF_FAME_KIND_LABELS,
  HALL_OF_FAME_KINDS,
  HALL_OF_FAME_PLACEMENT_LABELS,
  HALL_OF_FAME_TEAM_HONOR_PEOPLE,
  type EventSummary,
  type HallOfFameCategory,
  type HallOfFameContributionRank,
  type HallOfFameEntryInput,
  type HallOfFameFrameConfig,
  type HallOfFameKind,
  type HallOfFamePlacement,
  type HallOfFamePlacing,
  type HallOfFamePrefill,
  type HallOfFameStaffEntry,
  type Season,
} from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { FormDialog } from '../components/FormDialog';
import { HallOfFamePhoto } from '../components/HallOfFamePhoto';
import { ErrorNote, Loading } from '../components/marks';
import { api, del, post, put } from '../lib/api';
import { dateKey } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { checkUpload, imageForm, MAX_UPLOAD_MB, normalizePhoto, PHOTO_ACCEPT } from './HallOfFame';
import styles from './HallOfFame.module.css';
import { useConfirm } from '../components/ConfirmDialog';

const PLACEMENTS: HallOfFamePlacement[] = [1, 2, 3];

interface Person { userId: number | null; name: string; captain?: boolean; contributionRank?: HallOfFameContributionRank | null }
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
  people: placing.people.map((person) => ({ userId: person.userId, name: person.name, captain: person.captain, contributionRank: person.contributionRank })),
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
      people: row.people.map((person) => ({
        ...(person.userId ? { userId: person.userId } : { name: person.name }),
        ...(form.category === 'team' ? { captain: person.captain ?? false, contributionRank: person.contributionRank ?? null } : {}),
      })),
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
        <button className="btn btn-outline btn-small" type="button" disabled={!search.trim()} onClick={() => pick({ userId: null, name: search.trim() })}>只填名字</button>
      </div>
      {results.loading && query && <Loading />}
      {results.error && <ErrorNote message={results.error} />}
      {results.data && query && (
        results.data.length === 0
          ? <p className="field-hint">找不到符合的會員，可以按「只填名字」。</p>
          : <ul className={styles.results}>{results.data.slice(0, 8).map((player) => (
            <li key={player.id}>
              <button className="btn btn-outline btn-small" type="button" onClick={() => pick({ userId: player.id, name: player.displayName })}>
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
      <button className="btn btn-outline btn-small" type="button" aria-label={`移除 ${person.name}`} onClick={onRemove}>移除</button>
    </li>
  );
}

const CONTRIBUTION_RANKS: HallOfFameContributionRank[] = [1, 2, 3];

/** 戰隊隊員：可指定一位隊長與貢獻度前三名，前台會特別標示 */
function TeamMembers({ people, label, onChange }: { people: Person[]; label: string; onChange: (people: Person[]) => void }) {
  const setCaptain = (index: number) => onChange(people.map((person, i) => ({ ...person, captain: i === index })));
  // 同一個名次只能給一位：指定後從其他人身上拿掉
  const setRank = (index: number, rank: HallOfFameContributionRank | null) =>
    onChange(people.map((person, i) => (i === index ? { ...person, contributionRank: rank } : person.contributionRank === rank ? { ...person, contributionRank: null } : person)));
  return (
    <ul className={styles.members}>
      {people.map((person, i) => (
        <li key={i}>
          <span className={styles.memberName}>{person.name}{person.userId ? '' : <small>（非會員）</small>}</span>
          <label className={styles.memberOption}>
            <input type="radio" name={`${label}-captain`} checked={person.captain ?? false} onChange={() => setCaptain(i)} />
            隊長
          </label>
          <select className="select" aria-label={`${person.name} 的貢獻度名次`} value={person.contributionRank ?? ''} onChange={(event) => setRank(i, (Number(event.target.value) || null) as HallOfFameContributionRank | null)}>
            <option value="">貢獻度</option>
            {CONTRIBUTION_RANKS.map((rank) => <option key={rank} value={rank}>貢獻第 {rank} 名</option>)}
          </select>
          <button className="btn btn-outline btn-small" type="button" aria-label={`移除 ${person.name}`} onClick={() => onChange(people.filter((_, j) => j !== i))}>移除</button>
        </li>
      ))}
    </ul>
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
                      <button className="btn btn-outline btn-small" type="button" onClick={() => remove(row.key)}>移除這支戰隊</button>
                    </div>
                    <p className="field-hint">隊員（選填）：{row.people.length} 位，隊長排第一，其餘依貢獻度由高到低。前 {HALL_OF_FAME_TEAM_HONOR_PEOPLE} 位列為榮譽陣容，隊長與貢獻度前三名在前台有特殊標示。</p>
                    {row.people.length > 0 && <TeamMembers people={row.people} label={`${label}-${row.key}`} onChange={(people) => update(row.key, { people })} />}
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
  const { confirm, dialog } = useConfirm();
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const url = placement === null ? `/staff/hall-of-fame/${entry.id}/photo` : `/staff/hall-of-fame/${entry.id}/placement-photos/${placement}`;
  const team = entry.category === 'team';
  const current = placement === null ? entry.photoUrl : (entry.placementPhotos[placement] ?? null);
  // 戰隊類別沒有主照片，冠亞季軍各自一頁，照片直接當那一頁的登入證照片；都是選填，沒上傳時用戰隊頭像
  const label = placement === null ? '主照片' : `${HALL_OF_FAME_PLACEMENT_LABELS[placement]}${team ? '照片' : '獨照'}（選填）`;
  const shortLabel = label.replace('（選填）', '');
  const framed = placement === null || team;
  const fallback = team && placement !== null && !current ? (entry.placements.find((item) => item.placement === placement)?.photoUrl ?? null) : null;
  const action = useAction(async (kind: 'upload' | 'remove') => {
    if (kind === 'remove' && !(await confirm({ title: `移除${shortLabel}`, confirmLabel: `移除${shortLabel}`, body: '照片會從這個項目移除，之後可以再重新上傳。' }))) return;
    const next = kind === 'upload' ? await put<HallOfFameStaffEntry>(url, imageForm(checkUpload(await normalizePhoto(file)))) : await del<HallOfFameStaffEntry>(url);
    setFile(null);
    setInputKey((key) => key + 1);
    onUpdate(next, kind === 'upload' ? `${label}已更新` : `${label}已移除`);
  });
  return (
    <div className={styles.photoBox}>
      <h3>{label}</h3>
      <div className={framed ? styles.mainPreview : styles.smallPreview}>
        {framed
          ? <HallOfFamePhoto photoUrl={current ?? fallback} frame={entry.frame} alt={`${entry.title} ${label}`} />
          : current ? <img src={current} alt={label} /> : <span className="muted">尚未上傳</span>}
      </div>
      {team && placement !== null && !current && <p className="field-hint">{fallback ? '尚未上傳，前台使用戰隊頭像' : '尚未上傳，戰隊也沒有頭像'}</p>}
      <fieldset className={styles.fields} disabled={action.pending}>
        <input key={inputKey} type="file" accept={PHOTO_ACCEPT} aria-label={`選擇${label}`} onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        <div className={styles.actions}>
          <button className="btn btn-small" type="button" disabled={!file} onClick={() => void action.run('upload')}>{action.pending ? '上傳中…' : '上傳'}</button>
          {current && <button className="btn btn-outline btn-small" type="button" onClick={() => void action.run('remove')}>移除</button>}
        </div>
      </fieldset>
      {action.error && <ErrorNote message={action.error} />}
      {dialog}
    </div>
  );
}

interface EditorProps { entry?: HallOfFameStaffEntry; frames: HallOfFameFrameConfig[]; teams: Team[]; seasons: Season[]; onChange: () => void }

function Editor({ entry, frames, teams, seasons, onChange }: EditorProps) {
  const { confirm, dialog } = useConfirm();
  const navigate = useNavigate();
  const location = useLocation();
  const justCreated = Boolean((location.state as { created?: boolean } | null)?.created);
  const [saved, setSaved] = useState(entry);
  const [form, setForm] = useState<Form>(() => fromEntry(entry));
  const [notice, setNotice] = useState('');
  // 剛建立完直接打開照片視窗，引導使用者接著上傳
  const [photosOpen, setPhotosOpen] = useState(justCreated);
  // 儲存、換照片、公開後通知列表重抓
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    if (saved !== entry) onChangeRef.current();
  }, [saved, entry]);
  const [participants, setParticipants] = useState<number | null>(null);
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((current) => ({ ...current, [key]: value }));
  // 賽季選「未歸屬賽季」時，改列沒有賽季的賽事
  const [unseasoned, setUnseasoned] = useState(() => !entry?.season && !!entry?.event);
  const eventsInSeason = useResource<EventSummary[]>(unseasoned ? '/staff/events?season=none' : form.seasonId ? `/staff/events?season=${form.seasonId}` : null);
  const finished = (eventsInSeason.data ?? []).filter((event) => event.state === 'finished');

  const save = useAction(async () => {
    const input = toInput(form);
    // 新增時一律先存成草稿，上傳主照片後才能公開
    const result = saved ? await put<HallOfFameStaffEntry>(`/staff/hall-of-fame/${saved.id}`, input) : await post<HallOfFameStaffEntry>('/staff/hall-of-fame', { ...input, published: false });
    if (!saved) {
      onChangeRef.current();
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
    if (form.rows.length && !(await confirm({ title: '帶入名次', confirmLabel: '取代並帶入', body: '目前填寫的名次會被帶入的資料取代。' }))) return;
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
    if (!saved || !(await confirm({ title: '刪除名人堂項目', confirmLabel: '刪除這個項目', body: `「${saved.title}」和所有照片都會刪除，無法復原。` }))) return;
    await del(`/staff/hall-of-fame/${saved.id}`);
    onChangeRef.current();
    navigate('/admin/hall-of-fame', { replace: true });
  });

  const publish = useAction(async () => {
    if (!saved) return;
    const result = await put<HallOfFameStaffEntry>(`/staff/hall-of-fame/${saved.id}`, { ...toInput(fromEntry(saved)), published: true });
    setSaved(result);
    setForm((current) => ({ ...current, published: true }));
    setNotice('已公開，前台可以看到這個項目');
    closePhotos();
  });

  const onPhoto = (next: HallOfFameStaffEntry, message: string) => {
    setSaved(next);
    setNotice(message);
  };
  const closePhotos = () => {
    setPhotosOpen(false);
    // 新增流程走完（公開、存草稿或稍後再上傳）就直接回到列表
    if (justCreated) navigate('/admin/hall-of-fame', { replace: true });
  };
  const team = (saved?.category ?? form.category) === 'team';
  // 戰隊照片選填，不用等照片就能公開
  const needsPhoto = !team && !saved?.photoUrl;
  const step = !saved ? 1 : needsPhoto ? 2 : !saved.published ? 3 : null;
  const savedPlacements = saved ? PLACEMENTS.filter((placement) => saved.placings.some((placing) => placing.placement === placement)) : [];
  const switchCategory = async (category: HallOfFameCategory) => {
    if (category === form.category) return;
    if (form.rows.length && !(await confirm({ title: '切換類別', confirmLabel: '清除名次並切換', body: '切換類別會清除已填寫的名次。' }))) return;
    setForm((current) => ({ ...current, category, rows: [] }));
  };

  return (
    <div className={styles.editor}>
      {step !== null && (
        <ol className={styles.steps} aria-label="建立流程">
          {['填寫資料', team ? '上傳照片（選填）' : '上傳主照片', '公開到前台'].map((label, index) => (
            <li key={label} data-state={index + 1 < step ? 'done' : index + 1 === step ? 'current' : undefined} aria-current={index + 1 === step ? 'step' : undefined}>
              <span>{index + 1}</span>{label}
            </li>
          ))}
        </ol>
      )}
      <form className={styles.panel} onSubmit={(event) => { event.preventDefault(); void save.run(); }}>
        <fieldset className={styles.fields} disabled={save.pending}>
          <fieldset className={styles.inline}>
            <legend className="field-label">類別</legend>
            {(['individual', 'team'] as const).map((category) => (
              <label key={category}>
                <input type="radio" name="category" checked={form.category === category} onChange={() => void switchCategory(category)} />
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
              <select
                className="select"
                value={unseasoned ? 'none' : (form.seasonId ?? '')}
                onChange={(event) => {
                  const value = event.target.value;
                  setUnseasoned(value === 'none');
                  setForm((current) => ({ ...current, seasonId: Number(value) || null, eventId: null }));
                }}
              >
                <option value="">（不指定）</option>
                {seasons.map((season) => <option key={season.id} value={season.id}>{season.name}</option>)}
                <option value="none">（未歸屬賽季的賽事）</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">賽事（選填）</span>
              <select className="select" value={form.eventId ?? ''} disabled={!form.seasonId && !unseasoned} onChange={(event) => set('eventId', Number(event.target.value) || null)}>
                <option value="">{unseasoned ? '請選擇賽事' : form.seasonId ? '（不指定，整個賽季）' : '請先選賽季'}</option>
                {finished.map((event) => <option key={event.id} value={event.id}>{event.name}（{dateKey(event.startsAt)}，{event.confirmed} 人）</option>)}
                {form.eventId && !finished.some((event) => event.id === form.eventId) && <option value={form.eventId}>{saved?.event?.name ?? `賽事 #${form.eventId}`}</option>}
              </select>
            </label>
            <div className={styles.actions}>
              <button className="btn btn-outline" type="button" disabled={prefill.pending || (!form.seasonId && !form.eventId)} onClick={() => void prefill.run()}>
                {prefill.pending ? '帶入中…' : form.eventId ? '從賽事帶入前三名' : '從賽季排名帶入'}
              </button>
            </div>
            <p className="field-hint">選賽事時帶入該場的前三名；只選賽季時，個人帶入積分第一、戰隊帶入戰隊積分前三名。帶入後仍可修改。</p>
            {unseasoned && form.category === 'team' && <p className="field-hint">未歸屬賽季的賽事沒有戰隊積分，戰隊類別無法自動帶入，請手動填寫名次。</p>}
            {prefill.error && <ErrorNote message={prefill.error} />}
            {participants !== null && <p className="field-hint">這場共 {participants} 位選手參賽。</p>}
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

          {saved && (
            <label className={styles.publish}>
              <input type="checkbox" checked={form.published} disabled={needsPhoto} onChange={(event) => set('published', event.target.checked)} />
              公開在前台{needsPhoto && <small>（需要先上傳主照片）</small>}
            </label>
          )}
          <div className={styles.actions}>
            <button className="btn" type="submit">{save.pending ? '儲存中…' : saved ? '儲存' : '下一步：上傳照片'}</button>
            {saved && <button className="btn btn-outline btn-small btn-danger" type="button" disabled={remove.pending} onClick={() => void remove.run()}>刪除項目</button>}
          </div>
        </fieldset>
        <p role="status">{notice}</p>
        {save.error && <ErrorNote message={save.error} />}
        {remove.error && <ErrorNote message={remove.error} />}
      </form>

      {saved && (
        <section className={styles.panel} aria-label="照片">
          <h2>照片</h2>
          <div className={styles.photoSummary}>
            <div className={styles.thumb}><HallOfFamePhoto photoUrl={saved.photoUrl} frame={saved.frame} alt={`${saved.title} 主照片`} /></div>
            <div className={styles.rowText}>
              {team ? (
                <>
                  <span>冠亞季軍照片（選填）</span>
                  <small>{savedPlacements.map((placement) => `${HALL_OF_FAME_PLACEMENT_LABELS[placement]}：${saved.placementPhotos[placement] ? '已上傳' : '戰隊頭像'}`).join('　')}</small>
                </>
              ) : (
                <>
                  <span>{saved.photoUrl ? '主照片已上傳' : '還沒有主照片'}</span>
                  <small>名次獨照 {Object.values(saved.placementPhotos).filter(Boolean).length} 張</small>
                </>
              )}
            </div>
            <button className={needsPhoto ? 'btn' : 'btn btn-outline'} type="button" onClick={() => setPhotosOpen(true)}>{needsPhoto ? '上傳照片' : '管理照片'}</button>
          </div>
        </section>
      )}

      {saved && (
        <FormDialog open={photosOpen} title={justCreated ? `已建立「${saved.title}」，接著上傳照片` : '照片'} onClose={closePhotos} wide>
          <p className="field-hint">JPG、PNG、WebP、HEIC（iPhone 照片）、GIF、AVIF 或 TIFF 都可以，不超過 {MAX_UPLOAD_MB}MB，短邊至少 400 像素。系統會以中央為準裁成正方形，請上傳主體置中的照片。照片裡有一人或三人都可以。</p>
          <div className={styles.photos}>
            {!team && <PhotoUpload entry={saved} placement={null} onUpdate={onPhoto} />}
            {savedPlacements.map((placement) => (
              <PhotoUpload key={placement} entry={saved} placement={placement} onUpdate={onPhoto} />
            ))}
          </div>
          {team ? (
            <p className="field-hint">戰隊不用主照片：冠亞季軍各自一頁，照片就是那一頁的主圖。三張都是選填，沒上傳時用該戰隊的頭像。先填好名次並儲存，才會出現對應的上傳欄。</p>
          ) : (
            <p className="field-hint">名次獨照會在前台詳情頁顯示在該名次旁邊；儲存名次後才能上傳。</p>
          )}
          <div className={styles.dialogActions}>
            {saved.published ? (
              <button className="btn" type="button" onClick={closePhotos}>完成</button>
            ) : !needsPhoto ? (
              <>
                <button className="btn" type="button" disabled={publish.pending} onClick={() => void publish.run()}>{publish.pending ? '公開中…' : '公開到前台'}</button>
                <button className="btn btn-outline btn-small" type="button" onClick={closePhotos}>先存成草稿</button>
              </>
            ) : (
              <>
                <span className="muted">上傳主照片後即可公開到前台</span>
                <button className="btn btn-outline btn-small" type="button" onClick={closePhotos}>稍後再上傳</button>
              </>
            )}
          </div>
          {publish.error && <ErrorNote message={publish.error} />}
        </FormDialog>
      )}
      {dialog}
    </div>
  );
}

/** 新增（id 為 new）或編輯項目：在列表上以懸浮視窗開啟，關閉時回到列表 */
export function HallOfFameEditDialog({ id, onChange }: { id: string; onChange: () => void }) {
  const navigate = useNavigate();
  const isNew = id === 'new';
  const entry = useResource<HallOfFameStaffEntry>(isNew ? null : `/staff/hall-of-fame/${id}`);
  const frames = useResource<HallOfFameFrameConfig[]>('/staff/hall-of-fame-frames');
  const teams = useResource<Team[]>('/staff/teams');
  const seasons = useResource<Season[]>('/staff/seasons');
  const failed = [entry, frames, teams, seasons].find((resource) => resource.error);
  const ready = (isNew || entry.data) && frames.data && teams.data && seasons.data;
  const title = isNew ? '新增名人堂項目' : entry.data ? `編輯「${entry.data.title}」` : '編輯項目';
  return (
    <FormDialog open title={title} onClose={() => navigate('/admin/hall-of-fame')} wide>
      {failed ? <ErrorNote message={failed.error!} onRetry={failed.reload} />
        : !ready ? <Loading />
        : <Editor key={id} entry={entry.data} frames={frames.data!} teams={teams.data!} seasons={seasons.data!} onChange={onChange} />}
    </FormDialog>
  );
}
