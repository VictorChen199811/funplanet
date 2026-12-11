import { isTeamFormat, allowsBuyBack, type AvatarFrameConfig, type CustomTitleConfig, type RankingBarConfig, DEFAULT_HEAT_ADVANCE, DEFAULT_HEAT_SIZE, DEFAULT_TEAM_SIZE, FORMAT_LABELS, isEliminationFormat, MAX_TEAM_SIZE, MIN_TEAM_SIZE, GAME_FORMATS, GAME_LABELS, GAMES, heatLayout, prizePlace, type Game, type EventFormat, type EventPrize, type FormatOptions, type StaffEventDetail } from '@funplanet/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { api, patch, post } from '../lib/api';
import { useApp } from '../lib/app';
import { fromLocalInput, toLocalInput } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './admin.module.css';

interface BandForm {
  max: string | null;
  table: string[];
}

const defaultBands: BandForm[] = [
  { max: '20', table: ['3', '1'] },
  { max: '40', table: ['5', '3', '2'] },
  { max: null, table: ['10', '5', '3'] },
];

interface PrizeDraft {
  name: string;
}

interface FormState {
  bands: BandForm[];
  name: string;
  venueId: string;
  seasonId: number | null;
  startsAt: string;
  capacity: number;
  entryFee: number;
  participationPoints: number;
  attendancePoints: number;
  /** 參賽裝飾，格式同商城商品：avatarFrameId:<id>、customTitleId:<id>、rankingBarId:<id>；空字串表示不發 */
  decoration: string;
  game: Game;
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
    bands: defaultBands,
    name: '',
    venueId,
    seasonId,
    startsAt: '',
    capacity: 16,
    entryFee: 0,
    participationPoints: 0,
    attendancePoints: 0,
    decoration: '',
    game: 'beyblade',
    format: 'single_elimination',
    formatOptions: { seeding: 'random', thirdPlaceMatch: true, swissRounds: 4, pointsToWin: 4, placings: null, playoffSize: null, maxEntries: 1 },
    registrationOpensAt: toLocalInput(new Date().toISOString()),
    registrationClosesAt: '',
    publicRoster: true,
    prizes: [emptyPrize()],
    description: '',
  };
}

function fromEvent(e: StaffEventDetail): FormState {
  return {
    bands: e.pointsRule.bands.map((b) => ({ max: b.maxParticipants === null ? null : String(b.maxParticipants), table: b.table.map(String) })),
    name: e.name,
    venueId: e.venueId,
    seasonId: e.seasonId,
    startsAt: toLocalInput(e.startsAt),
    capacity: e.capacity,
    entryFee: e.entryFee,
    participationPoints: e.participationPoints,
    attendancePoints: e.attendancePoints,
    decoration: e.avatarFrameId ? `avatarFrameId:${e.avatarFrameId}` : e.customTitleId ? `customTitleId:${e.customTitleId}` : e.rankingBarId ? `rankingBarId:${e.rankingBarId}` : '',
    game: e.game,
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

/** 例如「預估 20 人：第 1 輪 4 組 → 第 2 輪 2 組 → 決賽 4 人」 */
function heatPreview(players: number, size: number, advance: number): string {
  if (players < 2 || size < 2 || advance < 1 || advance >= size) return '';
  const rounds = heatLayout(players, size, advance);
  const steps = rounds.map((r, i) =>
    i === rounds.length - 1 ? `決賽 ${r.groupSizes[0]} 人` : `第 ${i + 1} 輪 ${r.groupSizes.length} 組（每組 ${Math.min(...r.groupSizes)}${Math.min(...r.groupSizes) === Math.max(...r.groupSizes) ? '' : `–${Math.max(...r.groupSizes)}`} 人）`,
  );
  return `預估 ${players} 人：${steps.join(' → ')}`;
}

function decorationIds(value: string) {
  const [kind, ...rest] = value.split(':');
  const id = rest.join(':') || null;
  return {
    avatarFrameId: kind === 'avatarFrameId' ? id : null,
    customTitleId: kind === 'customTitleId' ? id : null,
    rankingBarId: kind === 'rankingBarId' ? id : null,
  };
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
  const decorations = useResource<{ frames: AvatarFrameConfig[]; titles: CustomTitleConfig[]; bars: RankingBarConfig[] }>('/staff/product-decorations');
  const decorationChoices = [
    ...(decorations.data?.frames ?? []).map((f) => ({ value: `avatarFrameId:${f.id}`, label: `頭像框：${f.name}`, enabled: f.enabled, staticUrl: f.staticUrl })),
    ...(decorations.data?.titles ?? []).map((f) => ({ value: `customTitleId:${f.id}`, label: `稱號：${f.name}`, enabled: f.enabled, staticUrl: f.staticUrl })),
    ...(decorations.data?.bars ?? []).map((f) => ({ value: `rankingBarId:${f.id}`, label: `姓名條：${f.name}`, enabled: f.enabled, staticUrl: f.staticUrl })),
  ];
  const [form, setForm] = useState<FormState | null>(id ? null : blank(
      config.venues[0]?.id ?? '',
      config.seasons.find((s) => s.id === config.currentSeasonId && s.openForEvents)?.id ?? null,
    ));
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
    const { bands, decoration, ...fields } = f;
    const body = {
      ...fields,
      ...decorationIds(decoration),
      pointsRule: { bands: bands.map((b) => ({ maxParticipants: b.max === null ? null : Number(b.max), table: b.table.map(Number) })) },
      prizes: toPrizes(f.prizes),
      startsAt: fromLocalInput(f.startsAt),
      registrationOpensAt: fromLocalInput(f.registrationOpensAt),
      registrationClosesAt: fromLocalInput(f.registrationClosesAt),
    };
    const eventId = id ?? (createdId !== null ? String(createdId) : null);
    let saved: StaffEventDetail;
    if (eventId) {
      const locked = existing.data?.state === 'running';
      const { game, format, formatOptions, ...rest } = body;
      saved = await patch<StaffEventDetail>(`/staff/events/${eventId}`, locked ? rest : { ...rest, game, format, formatOptions });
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
  /** 已結束或已取消的賽事只能查看設定 */
  const readOnly = existing.data?.state === 'finished' || existing.data?.state === 'cancelled';
  const formatLocked = existing.data?.state === 'running';
  const savedAlready = id !== undefined || createdId !== null;
  const shownCover = coverPreview ?? (removeCover ? null : (existing.data?.coverUrl ?? null));
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm({ ...form, [key]: value });
  /** 截止報名預設等於賽事開始，會跟著一起改；另外改過或清空的就不動 */
  const setStartsAt = (startsAt: string) =>
    setForm({ ...form, startsAt, registrationClosesAt: form.registrationClosesAt === form.startsAt ? startsAt : form.registrationClosesAt });
  const setOpt = <K extends keyof FormatOptions>(key: K, value: FormatOptions[K]) => setForm({ ...form, formatOptions: { ...form.formatOptions, [key]: value } });

  const updateBand = (index: number, next: Partial<BandForm>) =>
    set('bands', form.bands.map((band, i) => i === index ? { ...band, ...next } : band));
  const participantCount = existing.data?.participantCount ?? 0;
  const activeBandIndex = form.bands.findIndex((band) => band.max === null || participantCount <= Number(band.max));
  const maxes = form.bands.map((b) => b.max === null ? Infinity : Number(b.max));
  const bandErrors = form.bands.map((b, i) => {
    if (b.max === '') return `第 ${i + 1} 級距：請填寫人數上限${i === form.bands.length - 1 ? '，或勾選「不設人數上限」' : ''}。`;
    if (b.max !== null && (!Number.isInteger(Number(b.max)) || Number(b.max) < 1 || Number(b.max) > 256))
      return `第 ${i + 1} 級距：人數上限須為 1–256 的整數。`;
    if (b.max === null && i !== form.bands.length - 1) return `第 ${i + 1} 級距：只有最後一級可不設人數上限。`;
    if (i > 0 && maxes[i]! <= maxes[i - 1]!) return `第 ${i + 1} 級距：人數上限必須大於上一級。`;
    const rank = b.table.findIndex((value) => value.trim() === '' || !Number.isInteger(Number(value)) || Number(value) < 0 || Number(value) > 100);
    return rank >= 0 ? `第 ${i + 1} 級距：${prizePlace(rank)}積分須為 0–100 的整數。` : null;
  });
  const pointsErrors = bandErrors.filter((error): error is string => error !== null);
  const badList = pointsErrors.length > 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (badList) {
      document.getElementById('event-points')?.focus();
      return;
    }
    const saved = await save.run(form);
    if (saved) navigate(`/admin/events/${saved.id}`);
  };

  return (
    <div className="page">
      <h1 className="page-title">{readOnly ? `${existing.data!.name}：賽事設定` : id ? '編輯賽事' : '建立賽事'}</h1>
      {!id && <p className="page-lede">新賽事會先存成「未公開」，確認內容後再到賽事頁開放報名。</p>}
      {readOnly && <p className="page-lede">這場賽事{existing.data!.state === 'finished' ? '已結束' : '已取消'}，設定只能查看，無法修改。</p>}
      <form className={styles.eventForm} onSubmit={submit}>
        <fieldset className={styles.formFields} disabled={readOnly}>
        <section className={styles.formSection} aria-labelledby="event-basic">
          <h2 id="event-basic" className={styles.formSectionTitle}>基本資料</h2>
          <div className={`form-grid ${styles.sectionGrid}`}>
            <label className="field">
              <span className="field-label">賽事名稱</span>
              <input className="input" value={form.name} maxLength={40} required onChange={(e) => set('name', e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">開賽時間</span>
              <input className="input" type="datetime-local" value={form.startsAt} required onChange={(e) => setStartsAt(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">賽季</span>
              <select className="select" value={form.seasonId ?? ''} onChange={(e) => set('seasonId', e.target.value ? Number(e.target.value) : null)}>
                <option value="">不計入賽季</option>
                {/* 關閉的賽季不能再選；這場賽事原本就在關閉的賽季時仍顯示，避免存檔時被悄悄改掉 */}
                {config.seasons
                  .filter((s) => s.openForEvents || s.id === (existing.data?.seasonId ?? null))
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.openForEvents ? s.name : `${s.name}（已關閉）`}
                    </option>
                  ))}
              </select>
            </label>
            <div className="field">
              <span className="field-label">頂端圖片</span>
              <span className="field-hint">顯示在這場賽事頁的最上方。PNG、JPG 或 WebP，2MB 以內。儲存時會一起上傳。</span>
              {shownCover ? <img className={styles.poster} src={shownCover} alt="頂端圖片預覽" /> : <p className="muted">還沒有頂端圖片。</p>}
              {!readOnly && <div className="cluster">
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
                    className="btn btn-outline btn-small"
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
              </div>}
              {coverError && <p className="field-hint">{coverError}</p>}
            </div>
            <label className="field">
              <span className="field-label">說明</span>
              <textarea className="textarea" rows={4} maxLength={2000} value={form.description} onChange={(e) => set('description', e.target.value)} />
            </label>
          </div>
        </section>
        <section className={styles.formSection} aria-labelledby="event-registration">
          <h2 id="event-registration" className={styles.formSectionTitle}>報名</h2>
          <div className={`form-grid ${styles.sectionGrid}`}>
            <div className="cluster">
              <label className="field">
                <span className="field-label">{isTeamFormat(form.format) ? '名額（隊）' : '名額'}</span>
                <span className="field-hint">
                  {isTeamFormat(form.format) &&
                    `團體賽以隊伍計，每隊 ${form.formatOptions.teamSize ?? DEFAULT_TEAM_SIZE} 人，共可收 ${form.capacity * (form.formatOptions.teamSize ?? DEFAULT_TEAM_SIZE)} 人報名。`}
                  減少名額時，超出的正取會依報名順序轉為候補。
                </span>
                <input className="input num" type="number" min={2} max={256} value={form.capacity} required onChange={(e) => set('capacity', Number(e.target.value))} />
              </label>
              <label className="field">
                <span className="field-label">報名費（元）</span>
                <input className="input num" type="number" min={0} value={form.entryFee} required onChange={(e) => set('entryFee', Number(e.target.value))} />
              </label>
            </div>
            <div className="cluster">
              <label className="field">
                <span className="field-label">開放報名時間</span>
                <span className="field-hint">預設為建立賽事的時間；留空表示開放後立即可報名。</span>
                <input className="input" type="datetime-local" value={form.registrationOpensAt} onChange={(e) => set('registrationOpensAt', e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">截止報名時間</span>
                <span className="field-hint">預設為賽事開始的時間；留空表示到開始報到為止。</span>
                <input className="input" type="datetime-local" value={form.registrationClosesAt} onChange={(e) => set('registrationClosesAt', e.target.value)} />
              </label>
            </div>
            <label className="check">
              <input type="checkbox" checked={form.publicRoster} onChange={(e) => set('publicRoster', e.target.checked)} />
              公開報名名單
            </label>
          </div>
        </section>
        <section className={styles.formSection} aria-labelledby="event-format">
          <h2 id="event-format" className={styles.formSectionTitle}>賽制</h2>
          <div className={`form-grid ${styles.sectionGrid}`}>
            <label className="field">
              <span className="field-label">遊戲</span>
              <select
                className="select"
                value={form.game}
                disabled={formatLocked}
                onChange={(e) => {
                  const game = e.target.value as Game;
                  const allowed = GAME_FORMATS[game];
                  const format = allowed.includes(form.format) ? form.format : allowed[0]!;
                  setForm({
                    ...form,
                    game,
                    format,
                    formatOptions: {
                      ...form.formatOptions,
                      ...(allowsBuyBack(format) ? {} : { maxEntries: 1 }),
                      ...(format === 'heats' ? { heatSize: form.formatOptions.heatSize ?? DEFAULT_HEAT_SIZE, heatAdvance: form.formatOptions.heatAdvance ?? DEFAULT_HEAT_ADVANCE } : {}),
                    },
                  });
                }}
              >
                {GAMES.map((g) => (
                  <option key={g} value={g}>
                    {GAME_LABELS[g]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="form-grid" disabled={formatLocked}>
            {formatLocked && <p className="field-hint">已產生賽程，遊戲與賽制無法修改。</p>}
            {form.game === 'mini4wd' && (
              <>
                <div className="cluster">
                  <label className="field">
                    <span className="field-label">每組人數</span>
                    <input
                      className="input num"
                      type="number"
                      min={2}
                      max={16}
                      value={form.formatOptions.heatSize ?? DEFAULT_HEAT_SIZE}
                      required
                      onChange={(e) => setOpt('heatSize', Number(e.target.value))}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">每組晉級人數</span>
                    <input
                      className="input num"
                      type="number"
                      min={1}
                      max={Math.max(1, (form.formatOptions.heatSize ?? DEFAULT_HEAT_SIZE) - 1)}
                      value={form.formatOptions.heatAdvance ?? DEFAULT_HEAT_ADVANCE}
                      required
                      onChange={(e) => setOpt('heatAdvance', Number(e.target.value))}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">第 1 輪分組</span>
                    <select className="select" value={form.formatOptions.seeding} onChange={(e) => setOpt('seeding', e.target.value as FormatOptions['seeding'])}>
                      <option value="random">隨機</option>
                      <option value="registration">依報名順序</option>
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">取前幾名</span>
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
                </div>
                <p className="field-hint">
                  人數超過一組就平均分組，各組前幾名依樹狀圖進下一輪，直到剩一組決賽；每組至少淘汰 1 人。決賽排出全部名次，之前止步的選手依止步輪次與組內名次排名。
                </p>
                {heatPreview(existing.data?.confirmed || form.capacity, form.formatOptions.heatSize ?? DEFAULT_HEAT_SIZE, form.formatOptions.heatAdvance ?? DEFAULT_HEAT_ADVANCE) && (
                  <p className="notice">
                    {heatPreview(existing.data?.confirmed || form.capacity, form.formatOptions.heatSize ?? DEFAULT_HEAT_SIZE, form.formatOptions.heatAdvance ?? DEFAULT_HEAT_ADVANCE)}
                  </p>
                )}
                {(form.formatOptions.heatAdvance ?? DEFAULT_HEAT_ADVANCE) >= (form.formatOptions.heatSize ?? DEFAULT_HEAT_SIZE) && (
                  <p className="field-hint">每組晉級人數要少於每組人數。</p>
                )}
              </>
            )}
            {form.game !== 'mini4wd' && <>
            <div className="cluster">
              {form.game === 'coin' ? (
                <p className="field">
                  <span className="field-label">類型</span>
                  <span>{FORMAT_LABELS.single_elimination}（每場只記勝負）</span>
                </p>
              ) : (
              <label className="field">
                <span className="field-label">類型{form.game === 'pokemon_dice' && '（每場只記勝負）'}</span>
                <select
                  className="select"
                  value={form.format}
                  onChange={(e) => {
                    const format = e.target.value as EventFormat;
                    const options = allowsBuyBack(format) ? form.formatOptions : { ...form.formatOptions, maxEntries: 1 };
                    setForm({
                      ...form,
                      format,
                      formatOptions:
                        isTeamFormat(format)
                          ? {
                              ...options,
                              teamSize: options.teamSize ?? DEFAULT_TEAM_SIZE,
                              teamIndividualPoints: options.teamIndividualPoints ?? true,
                              teamClubPoints: options.teamClubPoints ?? true,
                            }
                          : options,
                    });
                  }}
                >
                  {GAME_FORMATS[form.game].map((f) => (
                    <option key={f} value={f}>
                      {FORMAT_LABELS[f]}
                    </option>
                  ))}
                </select>
              </label>
              )}
              {form.game === 'beyblade' && <label className="field">
                <span className="field-label">{isTeamFormat(form.format) ? '隊伍先得幾分獲勝' : '先得幾分獲勝'}</span>
                <input
                  className="input num"
                  type="number"
                  min={1}
                  max={20}
                  value={form.formatOptions.pointsToWin}
                  required
                  onChange={(e) => setOpt('pointsToWin', Number(e.target.value))}
                />
              </label>}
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
                <span className="field-hint">只有前幾名記錄名次與積分，留空表示全部排名；不會少於前 4 名或獎項數。淘汰賽同輪敗者在這個名次內會加打排位賽。</span>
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
              {!isEliminationFormat(form.format) && (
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
            {isTeamFormat(form.format) && (
              <>
                <p className="field-hint">
                  選手報名後可以在賽事頁自己建隊、用隊伍代碼加入，工作人員也可以在賽事管理頁建立隊伍與分配隊員；
                  {form.format === 'team_round_robin' ? '每隊與其他隊各打一場，依勝場、淨勝分、總得分排名。' : '隊伍之間打單淘汰。'}每位隊員使用一顆陀螺，兩隊依出場順序一對一各打一局，得分累加到隊伍，
                  先達到目標分數的隊伍獲勝；一輪打完都沒達到，就重新排出場順序繼續打。
                </p>
                <div className="cluster">
                  <label className="field">
                    <span className="field-label">每隊人數</span>
                    <span className="field-hint">開賽時每隊都要剛好這麼多位已報到的隊員。</span>
                    <input
                      className="input num"
                      type="number"
                      min={MIN_TEAM_SIZE}
                      max={MAX_TEAM_SIZE}
                      value={form.formatOptions.teamSize ?? DEFAULT_TEAM_SIZE}
                      required
                      onChange={(e) => setOpt('teamSize', Number(e.target.value))}
                    />
                  </label>
                </div>
                <div className="field">
                  <span className="field-label">積分</span>
                  <span className="field-hint">隊員都拿到隊伍的名次，名次積分依隊伍數套用積分表。兩項都不勾時只記名次、不給積分。</span>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={form.formatOptions.teamIndividualPoints ?? true}
                      onChange={(e) => setOpt('teamIndividualPoints', e.target.checked)}
                    />
                    計入個人積分（每位隊員各拿一份）
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={form.formatOptions.teamClubPoints ?? true} onChange={(e) => setOpt('teamClubPoints', e.target.checked)} />
                    計入戰隊積分（加到隊員各自所屬的戰隊）
                  </label>
                </div>
              </>
            )}
            {isEliminationFormat(form.format) && (
              <div className="cluster">
                <label className="field">
                  <span className="field-label">首輪配對</span>
                  <select className="select" value={form.formatOptions.seeding} onChange={(e) => setOpt('seeding', e.target.value as FormatOptions['seeding'])}>
                    <option value="random">隨機</option>
                    <option value="registration">{isTeamFormat(form.format) ? '依隊伍建立順序' : '依報名順序'}</option>
                  </select>
                </label>
                {allowsBuyBack(form.format) && <label className="field">
                  <span className="field-label">{isTeamFormat(form.format) ? '買命：每隊最多報名幾次' : '買命：每人最多報名幾次'}</span>
                  <span className="field-hint">
                    {isTeamFormat(form.format)
                      ? '1 表示不開放。2 以上時隊伍滿員後，隊長可以在賽事頁整隊再報名一次（工作台也可以），每位隊員各多一筆報名、各付一次報名費，組成新的一隊各占一個籤位；首輪不會抽到自己隊，每次報名的積分都會加總。'
                      : '1 表示不開放。2 以上時同一人可以重複報名，每次報名各占一個籤位、各付一次報名費；首輪不會抽到自己，每條命的積分都會加總。'}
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
                </label>}
              </div>
            )}
            {(isEliminationFormat(form.format) || form.formatOptions.playoffSize !== null) && (
              <p className="field-hint">每場至少分出前 4 名，一定會打季軍賽；獎項超過 4 個時，依獎項數加打排位賽分出名次。</p>
            )}
            </>}
          </fieldset>
        </section>
        <section className={styles.formSection} aria-labelledby="event-rewards">
          <h2 id="event-rewards" className={styles.formSectionTitle}>參賽獎勵</h2>
          <p className="field-hint">獎項由工作人員現場發放；參賽點數與裝飾在完賽結算時自動發給每位參賽選手。</p>
          <div className={`form-grid ${styles.sectionGrid}`}>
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
                      className="btn btn-outline btn-small"
                      onClick={() => set('prizes', form.prizes.filter((_, i) => i !== index))}
                    >
                      刪除
                    </button>
                  </li>
                ))}
              </ul>
              {form.prizes.length < 20 && (
                <button type="button" className="btn btn-outline btn-small" onClick={() => set('prizes', [...form.prizes, emptyPrize()])}>
                  加一個獎項
                </button>
              )}
            </div>
            <label className="field">
                <span className="field-label">參賽點數</span>
                <span className="field-hint">完賽後每位選手各得的商城點數；0 表示不發。</span>
                <input
                  className="input num"
                  type="number"
                  min={0}
                  max={10000}
                  value={form.participationPoints}
                  required
                  onChange={(e) => set('participationPoints', Number(e.target.value))}
                />
              </label>
            <div className="field">
              <label className="field-label" htmlFor="event-decoration">參賽裝飾</label>
              <span className="field-hint">完賽後發給每位參賽選手，已擁有的選手不會重複取得；選手可自行到稱號頁套用。</span>
              {decorations.error && <ErrorNote message={decorations.error} onRetry={decorations.reload} />}
              <select
                id="event-decoration"
                className="select"
                value={form.decoration}
                disabled={decorations.loading || Boolean(decorations.error)}
                onChange={(e) => set('decoration', e.target.value)}
              >
                <option value="">不發裝飾</option>
                {form.decoration && !decorationChoices.some((c) => c.value === form.decoration) && (
                  <option value={form.decoration} disabled>
                    目前設定的裝飾（已刪除）
                  </option>
                )}
                {decorationChoices.map((c) => (
                  <option key={c.value} value={c.value} disabled={!c.enabled && c.value !== form.decoration}>
                    {c.label}
                    {!c.enabled ? '（已停用）' : ''}
                  </option>
                ))}
              </select>
              {(() => {
                const chosen = decorationChoices.find((c) => c.value === form.decoration);
                return chosen ? <img src={chosen.staticUrl} alt={`${chosen.label} 預覽`} className={styles.decorationPreview} /> : null;
              })()}
            </div>
          </div>
        </section>
        <section className={styles.formSection} aria-labelledby="event-points-title">
          <h2 id="event-points-title" className={styles.formSectionTitle}>積分規則</h2>
          <fieldset id="event-points" tabIndex={-1} className={styles.pointsEditor}>
            <legend className="visually-hidden">積分規則</legend>
            <p className="field-hint">{formatLocked
              ? `本場已開賽，共 ${participantCount} 位選手（買命每條命各算一人）。以下為本場適用的名次積分，可在完賽結算前調整。`
              : '依實際完賽人數選用級距。每個名次分開填寫，0 表示不給分；未列出的名次不給分。'}</p>
            {formatLocked && activeBandIndex === -1 && <p className="notice">目前人數沒有對應的積分級距，本場各名次積分為 0。</p>}
            {form.bands.map((band, i) => (!formatLocked || i === activeBandIndex) && (
              <div key={i} className={styles.pointsBand}>
                <div className={styles.pointsHeading}>
                  <strong>{formatLocked ? `本場 ${participantCount} 人` : <>{i === 0 ? '1' : Number.isFinite(maxes[i - 1]) ? maxes[i - 1]! + 1 : '—'}{band.max === null ? ' 人以上' : `–${band.max} 人`}</>}</strong>
                  {!formatLocked && form.bands.length > 1 && (
                    <button type="button" className="btn btn-outline btn-small" aria-label={`刪除第 ${i + 1} 個人數級距`}
                      onClick={() => {
                        const rest = form.bands.filter((_, j) => j !== i);
                        // 只剩一組時不設人數上限，免得人數超過就沒有名次積分
                        set('bands', rest.length === 1 ? [{ ...rest[0]!, max: null }] : rest);
                      }}>刪除級距</button>
                  )}
                </div>
                {!formatLocked && <div className={styles.pointsRange}>
                  <label className="field">
                    <span className="field-label">人數上限</span>
                    <input className="input num" type="number" min={1} max={256} required={band.max !== null}
                      aria-label={`級距 ${i + 1} 人數上限`} disabled={band.max === null} placeholder="不限"
                      value={band.max ?? ''} onChange={(e) => updateBand(i, { max: e.target.value })} />
                  </label>
                  {i === form.bands.length - 1 && (
                    <label className="check">
                      <input type="checkbox" checked={band.max === null}
                        onChange={(e) => updateBand(i, { max: e.target.checked ? null : String(Math.min(256, (maxes[i - 1] ?? 0) + 20)) })} />
                      不設人數上限
                    </label>
                  )}
                </div>}
                <div className={styles.pointsRanks}>
                  {band.table.map((value, rank) => (
                    <label className="field" key={rank}>
                      <span className="field-label">{prizePlace(rank)}</span>
                      <input className="input num" type="number" inputMode="numeric" min={0} max={100} required
                        aria-label={`級距 ${i + 1} ${prizePlace(rank)}積分`} value={value}
                        onChange={(e) => updateBand(i, { table: band.table.map((v, r) => r === rank ? e.target.value : v) })} />
                    </label>
                  ))}
                </div>
                {bandErrors[i] && <p className="field-hint" role="alert">{bandErrors[i]}</p>}
                <div className={styles.pointsActions}>
                  {band.table.length < 16 && <button type="button" className="btn btn-outline btn-small"
                    onClick={() => updateBand(i, { table: [...band.table, '0'] })}>新增{prizePlace(band.table.length)}積分</button>}
                  {band.table.length > 1 && <button type="button" className="btn btn-outline btn-small"
                    onClick={() => updateBand(i, { table: band.table.slice(0, -1) })}>移除{prizePlace(band.table.length - 1)}</button>}
                </div>
              </div>
            ))}
            {!formatLocked && form.bands.length < 8 && <button type="button" className="btn btn-outline btn-small" onClick={() => {
              const bands = form.bands.map((band, i) => band.max === null
                ? { ...band, max: String(Math.min(256, (maxes[i - 1] ?? 0) + 20)) } : band);
              set('bands', [...bands, { max: null, table: ['3', '1', '0'] }]);
            }}>新增人數級距</button>}
            {badList && <p className="field-hint" role="alert">請填寫 0–100 的整數積分；人數上限須為 1–256 並依序遞增，只有最後一級可不設上限。</p>}
            <label className="field">
              <span className="field-label">參賽積分（賽季衝刺）</span>
              <span className="field-hint">完賽後每位參賽選手不論名次，各再加這麼多賽季積分，計入排行榜；買幾次命就加幾次。適合賽季末衝刺場次，0 表示不給。</span>
              <input
                className="input num"
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                value={form.attendancePoints}
                required
                onChange={(e) => set('attendancePoints', Number(e.target.value))}
              />
            </label>
            <p className="field-hint">僅套用於這場賽事。已結算的積分請到 <Link to="/admin/points">積分</Link> 調整。</p>
          </fieldset>
        </section>
        </fieldset>
        {readOnly ? (
          <Link to={`/admin/events/${id}`}>回到賽事</Link>
        ) : (
          <>
        {badList && (
          <div className={`notice ${styles.wide}`} role="alert">
            <strong>請先修正積分設定</strong>
            {pointsErrors.map((error) => <p key={error}>{error}</p>)}
            <a href="#event-points">回到積分規則</a>
          </div>
        )}
        <div className="cluster">
          <button type="submit" className="btn" disabled={save.pending}>
            {savedAlready ? '儲存變更' : '建立賽事'}
          </button>
          <Link to={id ? `/admin/events/${id}` : createdId !== null ? `/admin/events/${createdId}` : '/admin'}>不儲存離開</Link>
        </div>
        {createdId !== null && save.error && <p className="field-hint">賽事已建立，這次圖片沒有上傳。可以再選一次後按儲存變更。</p>}
        {save.error && <ErrorNote message={save.error} />}
          </>
        )}
      </form>
    </div>
  );
}
