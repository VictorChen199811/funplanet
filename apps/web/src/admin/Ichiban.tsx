import {
  ICHIBAN_LIST_LABELS,
  ICHIBAN_LISTS,
  ichibanNote,
  type IchibanHit,
  type IchibanList,
  type IchibanSettings,
} from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { FormDialog } from '../components/FormDialog';
import { ErrorNote, Loading } from '../components/marks';
import { del, patch, post, put } from '../lib/api';
import { formatDate, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './admin.module.css';
import { useStaff } from './staff';
import { PlayerFinder, RecordActions, useBoardSeason, type StaffPlayer } from './StaffBoards';

interface DrawRecord {
  id: number;
  userId: number;
  draws: number;
  amount: number;
  hits: IchibanHit[];
  note: string;
  staffName: string;
  createdAt: string;
  points: number | null;
}

interface IchibanLedger {
  user: { id: number; memberNo: string; displayName: string; teamName: string | null; pointBalance: number };
  totals: { draws: number; amount: number; hits: number; hitPoints: number; dryDraws: number; streak: number };
  records: DrawRecord[];
}

function hitText(hits: IchibanHit[]) {
  return hits.length > 0 ? hits.map((h) => `${h.label}×${h.count}`).join('、') : '沒中大賞';
}

/** 一番賞達人：登記與榜單設定兩個分頁；設定只有管理員能改 */
export function Ichiban() {
  const { can } = useStaff();
  return (
    <>
      {can('admin') && (
        <nav className="tabs" aria-label="一番賞達人">
          <NavLink to="" end className="tab">
            抽賞登記
          </NavLink>
          <NavLink to="settings" className="tab">
            榜單設定
          </NavLink>
        </nav>
      )}
      <Outlet />
    </>
  );
}

/** 工作人員每次替選手登記抽了幾抽、中了哪些大賞，三個榜都從這裡算 */
export function IchibanDraws() {
  const { can } = useStaff();
  const { seasonId, field: seasonField } = useBoardSeason();
  const settings = useResource<IchibanSettings>(seasonId ? `/staff/seasons/${seasonId}/ichiban/settings` : null);
  const [player, setPlayer] = useState<StaffPlayer | null>(null);
  const [draws, setDraws] = useState('');
  const [amount, setAmount] = useState('');
  const [amountTouched, setAmountTouched] = useState(false);
  const [hits, setHits] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [points, setPoints] = useState('');
  const [done, setDone] = useState<string | null>(null);
  /** 正在修改的登記；null 表示表單是新增 */
  const [editing, setEditing] = useState<DrawRecord | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  /** 按「編輯」後把表單捲回視窗裡，游標放在第一個欄位 */
  const focusForm = () =>
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      formRef.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    });

  const ledger = useResource<IchibanLedger>(seasonId && player ? `/staff/seasons/${seasonId}/ichiban/players/${player.id}` : null);
  const recent = useResource<(DrawRecord & { userName: string })[]>(seasonId ? `/staff/seasons/${seasonId}/ichiban/draws` : null);

  const price = settings.data?.drawPrice ?? 0;
  const drawCount = Number(draws);
  // 沒手動改過金額時，跟著抽數自動帶出
  useEffect(() => {
    if (!amountTouched) setAmount(Number.isInteger(drawCount) && drawCount > 0 ? String(drawCount * price) : '');
  }, [drawCount, price, amountTouched]);

  const current = settings.data?.grades ?? [];
  // 修改舊紀錄時，後來從設定刪掉的大賞也列出來，才不會一儲存就消失
  const grades: { key: string; label: string; points: number | null }[] = [
    ...current,
    ...(editing?.hits.filter((h) => !current.some((g) => g.key === h.key)).map((h) => ({ key: h.key, label: h.label, points: null })) ?? []),
  ];
  const hitList = grades.map((g) => ({ key: g.key, count: Number(hits[g.key] || 0) }));
  const hitsValid = hitList.every((h) => Number.isInteger(h.count) && h.count >= 0);
  const hitCount = hitList.reduce((sum, h) => sum + (h.count || 0), 0);
  const amountValue = Number(amount);
  const pointAmount = points.trim() ? Number(points) : 0;
  const pointsValid = Number.isInteger(pointAmount) && pointAmount >= 0 && pointAmount <= 1000;
  const valid =
    Number.isInteger(drawCount) && drawCount >= 1 && drawCount <= 999 && Number.isInteger(amountValue) && amountValue >= 0 && hitsValid && hitCount <= drawCount + 2 && (editing !== null || pointsValid);

  const save = useAction(async () => {
    if (!seasonId || !player) return;
    const fields = { draws: drawCount, amount: amountValue, hits: hitList.filter((h) => h.count > 0), note };
    const next = editing
      ? await patch<IchibanLedger>(`/staff/seasons/${seasonId}/ichiban/draws/${editing.id}`, fields)
      : await post<IchibanLedger>(`/staff/seasons/${seasonId}/ichiban/draws`, { userId: player.id, ...fields, points: pointAmount });
    ledger.setData(next);
    void recent.reload();
    return next;
  });

  const remove = useAction(async (drawId: number) => {
    if (!seasonId) return;
    const next = await del<IchibanLedger>(`/staff/seasons/${seasonId}/ichiban/draws/${drawId}`);
    ledger.setData(next);
    void recent.reload();
    setDone(`已刪除 ${next.user.displayName} 的一筆一番賞登記。`);
  });

  const startEdit = (r: DrawRecord) => {
    setEditing(r);
    setDraws(String(r.draws));
    setAmount(String(r.amount));
    setAmountTouched(true);
    setHits(Object.fromEntries(r.hits.map((h) => [h.key, String(h.count)])));
    setNote(r.note);
    setPoints('');
    save.setError(null);
    focusForm();
  };

  const resetForm = () => {
    setEditing(null);
    save.setError(null);
    setDraws('');
    setAmount('');
    setAmountTouched(false);
    setHits({});
    setNote('');
    setPoints('');
  };
  const close = () => {
    setPlayer(null);
    remove.setError(null);
    resetForm();
  };

  const shown = ledger.data && player && ledger.data.user.id === player.id ? ledger.data : null;
  const lists = settings.data ? ICHIBAN_LISTS.filter((l) => settings.data![l].enabled) : [];

  return (
    <>
      <p className="muted">
        每次選手抽完一番賞，登記抽數與抽中的大賞，歐洲榜、非洲榜、課長榜會自動計算。不會影響賽事積分與戰隊積分，每個賽季分開計算。
      </p>
      {seasonField}
      {settings.data && (
        <p className="field-hint">
          目前單抽 {settings.data.drawPrice} 元；大賞：{grades.length > 0 ? grades.map((g) => `${g.label} ${g.points} 分`).join('、') : '尚未設定'}；前台開放：{lists.length > 0 ? lists.map((l) => ICHIBAN_LIST_LABELS[l]).join('、') : '無'}。
          {can('admin') && (
            <>
              {' '}
              <Link to="settings">修改榜單設定</Link>
            </>
          )}
        </p>
      )}
      {settings.error && <ErrorNote message={settings.error} onRetry={settings.reload} />}

      <PlayerFinder
        paused={player !== null}
        onPick={(p) => {
          setPlayer(p);
          setDone(null);
        }}
      />

      {done && (
        <p className="notice" role="status">
          {done}
        </p>
      )}

      <FormDialog open={player !== null} wide title={player ? `一番賞｜${player.displayName}` : '一番賞'} onClose={close}>
        {ledger.loading && !shown && <Loading label="正在載入紀錄" />}
        {ledger.error && !ledger.loading && <ErrorNote message={ledger.error} onRetry={ledger.reload} />}
        {shown && (
          <>
            <p className="muted">
              <span className="num">{shown.user.memberNo}</span>
              {shown.user.teamName ? `　${shown.user.teamName}` : ''}
            </p>
            <div className={styles.counts}>
              <div className={styles.count}>
                <span className={`${styles.countValue} num`}>{shown.totals.hitPoints}</span>
                <span className={styles.countLabel}>大賞分數（歐洲）</span>
              </div>
              <div className={styles.count}>
                <span className={`${styles.countValue} num`}>{settings.data?.africa.metric === 'streak' ? shown.totals.streak : shown.totals.dryDraws}</span>
                <span className={styles.countLabel}>{settings.data?.africa.metric === 'streak' ? '連續槓龜抽數（非洲）' : '槓龜抽數（非洲）'}</span>
              </div>
              <div className={styles.count}>
                <span className={`${styles.countValue} num`}>{shown.totals.draws}</span>
                <span className={styles.countLabel}>總抽數</span>
              </div>
              <div className={styles.count}>
                <span className={`${styles.countValue} num`}>{shown.totals.amount}</span>
                <span className={styles.countLabel}>消費金額（元）</span>
              </div>
            </div>
            <form
              ref={formRef}
              style={{ scrollMarginTop: '5rem' }}
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                const wasEditing = editing !== null;
                const next = await save.run();
                if (next && wasEditing) {
                  setDone(`已修改 ${next.user.displayName} 的一番賞登記。`);
                  resetForm();
                } else if (next) {
                  const picked = grades.flatMap((g) => (Number(hits[g.key] || 0) > 0 ? [`${g.label}×${hits[g.key]}`] : []));
                  setDone(
                    `已登記 ${next.user.displayName} ${drawCount} 抽、${amountValue} 元：${picked.length > 0 ? picked.join('、') : '沒中大賞'}。` +
                      (pointAmount > 0 ? `同時發放 ${pointAmount} 點，點數餘額 ${next.user.pointBalance} 點。` : ''),
                  );
                  close();
                }
              }}
            >
              {editing && (
                <p className="notice">
                  正在修改 {formatDate(editing.createdAt)} {formatTime(editing.createdAt)} 的登記（原本 {editing.draws} 抽、{hitText(editing.hits)}）。
                  {editing.points ? `當時同步發的 ${editing.points} 點不會跟著改。` : ''}
                </p>
              )}
              <div className="cluster">
                <label className="field" style={{ maxWidth: '10rem' }}>
                  <span className="field-label">抽數</span>
                  <input className="input num" inputMode="numeric" value={draws} required data-autofocus="" placeholder="例如 10" onChange={(e) => setDraws(e.target.value)} />
                </label>
                <label className="field" style={{ maxWidth: '12rem' }}>
                  <span className="field-label">消費金額（元）</span>
                  <input
                    className="input num"
                    inputMode="numeric"
                    value={amount}
                    required
                    onChange={(e) => {
                      setAmountTouched(true);
                      setAmount(e.target.value);
                    }}
                  />
                </label>
              </div>
              {!editing && <p className="field-hint">金額會依單抽 {price} 元自動帶出，遇到不同價格的一番賞可以直接改。</p>}
              {grades.length > 0 ? (
                <fieldset className={styles.gradeCounts}>
                  <legend className="field-label">抽中的大賞（沒中就全部留空）</legend>
                  {grades.map((g) => (
                    <label key={g.key} className="field">
                      <span className="field-label">
                        {g.label}
                        <span className="muted">　{g.points === null ? '已從設定移除' : `${g.points} 分`}</span>
                      </span>
                      <input
                        className="input num"
                        inputMode="numeric"
                        value={hits[g.key] ?? ''}
                        placeholder="0"
                        onChange={(e) => setHits((cur) => ({ ...cur, [g.key]: e.target.value }))}
                      />
                    </label>
                  ))}
                </fieldset>
              ) : (
                <p className="notice">還沒有設定大賞，這次只會算進非洲榜與課長榜。</p>
              )}
              {hitCount > drawCount + 2 && drawCount > 0 && <p className="notice notice-error">抽中的大賞比抽數還多，請檢查一下。</p>}
              <div className="cluster">
                <label className="field" style={{ flex: '1 1 16rem' }}>
                  <span className="field-label">備註</span>
                  <input className="input" value={note} maxLength={200} placeholder="例如：鬼滅之刃第 3 彈" onChange={(e) => setNote(e.target.value)} />
                </label>
                {!editing && (
                  <label className="field" style={{ maxWidth: '14rem' }}>
                    <span className="field-label">同步發放點數</span>
                    <input className="input num" inputMode="numeric" value={points} placeholder="不發點數就留空" onChange={(e) => setPoints(e.target.value)} />
                  </label>
                )}
              </div>
              {!editing && <p className="field-hint">點數是點數商城用的，一次最多 1000 點。目前餘額 {shown.user.pointBalance} 點。</p>}
              <div className="cluster">
                <button type="submit" className="btn" disabled={save.pending || !valid}>
                  {editing ? '儲存修改' : `登記 ${drawCount > 0 ? `${drawCount} 抽` : ''}`}
                  {!editing && pointAmount > 0 && pointsValid ? `並發 ${pointAmount} 點` : ''}
                </button>
                {editing && (
                  <button type="button" className="btn btn-outline btn-small" onClick={resetForm}>
                    取消修改
                  </button>
                )}
              </div>
              {save.error && <ErrorNote message={save.error} />}
            </form>
            {shown.records.length > 0 && (
              <div className="table-scroll table-stack">
                <table className="table">
                  <caption className="section-title">這位選手本季的登記</caption>
                  <thead>
                    <tr>
                      <th scope="col">時間</th>
                      <th scope="col">抽數</th>
                      <th scope="col">金額</th>
                      <th scope="col">大賞</th>
                      <th scope="col">備註</th>
                      <th scope="col">操作者</th>
                      <th scope="col">
                        <span className="visually-hidden">操作</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.records.map((r) => (
                      <tr key={r.id} className={editing?.id === r.id ? styles.editingRow : undefined}>
                        <td className="num" data-label="時間">
                          {formatDate(r.createdAt)} {formatTime(r.createdAt)}
                        </td>
                        <td className="num" data-label="抽數">
                          {r.draws}
                        </td>
                        <td className="num" data-label="金額">
                          {r.amount}
                        </td>
                        <td data-label="大賞">{hitText(r.hits)}</td>
                        <td data-label="備註">
                          {r.note || '—'}
                          {r.points ? `（點數 +${r.points}）` : ''}
                        </td>
                        <td data-label="操作者">{r.staffName}</td>
                        <td data-label="操作">
                          <RecordActions
                            label={`${formatDate(r.createdAt)} ${r.draws} 抽`}
                            editing={editing?.id === r.id}
                            pending={remove.pending}
                            onEdit={() => startEdit(r)}
                            onDelete={() => remove.run(r.id)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {remove.error && <ErrorNote message={remove.error} />}
                <p className="field-hint">修改或刪除都會即時反映在三個榜上，也會記在稽核報表。當時同步發出的點數不會跟著改或收回，需要的話請到商城點數調整。</p>
              </div>
            )}
          </>
        )}
      </FormDialog>

      <section className="section">
        <h2 className="section-title">最近 5 筆一番賞登記</h2>
        {recent.loading && !recent.data && <Loading />}
        {recent.error && <ErrorNote message={recent.error} onRetry={recent.reload} />}
        {recent.data && recent.data.length === 0 && <p className="muted">這個賽季還沒有一番賞的登記。</p>}
        {recent.data && recent.data.length > 0 && (
          <ol className={styles.audit}>
            {recent.data.map((r) => (
              <li key={r.id}>
                <div>
                  <button
                    type="button"
                    className={`btn-link ${styles.recentName}`}
                    aria-haspopup="dialog"
                    onClick={() => {
                      setPlayer({ id: r.userId, displayName: r.userName, memberNo: '', teamName: null });
                      setDone(null);
                    }}
                  >
                    {r.userName}
                  </button>
                  <span>{`　${r.draws} 抽 ${r.amount} 元：${hitText(r.hits)}${r.points ? `，點數 +${r.points}` : ''}`}</span>
                </div>
                <div className="muted">
                  {r.staffName}　{formatDate(r.createdAt)} {formatTime(r.createdAt)}
                </div>
              </li>
            ))}
          </ol>
        )}
        {recent.data && recent.data.length > 0 && can('admin') && (
          <p className={styles.auditMore}>
            <Link to={`/admin/audit?category=board-points${seasonId ? `&seasonId=${seasonId}` : ''}`}>在稽核報表查看全部</Link>
          </p>
        )}
      </section>
    </>
  );
}

const LIST_HINTS: Record<IchibanList, string> = {
  euro: '比誰手氣好：抽到越多、越大的大賞，分數越高。',
  africa: '比誰手氣差：抽很多次都沒中大賞的人排前面。',
  whale: '比誰抽得多：依抽數或消費金額排名。',
};

const METRIC_OPTIONS: { [L in IchibanList]: { value: IchibanSettings[L]['metric']; label: string; hint: string }[] } = {
  euro: [
    { value: 'points', label: '大賞分數合計', hint: '抽得多的人比較有優勢。' },
    { value: 'rate', label: '每 10 抽平均分數', hint: '看手氣不看抽數，建議搭配最低抽數，避免 1 抽就中的人霸榜。' },
  ],
  africa: [
    { value: 'total', label: '整季槓龜抽數合計', hint: '每次登記沒中任何大賞，抽數就累加上去。' },
    { value: 'streak', label: '目前連續槓龜抽數', hint: '抽中大賞就歸零，最能反映「現在有多非」。' },
  ],
  whale: [
    { value: 'draws', label: '總抽數', hint: '前台只顯示抽數。' },
    { value: 'amount', label: '消費金額', hint: '前台會公開每位選手的消費金額，請先確認選手同意。' },
  ],
};

function newGradeKey(existing: string[]) {
  let i = existing.length + 1;
  while (existing.includes(`g${i}`)) i += 1;
  return `g${i}`;
}

/** 管理員設定大賞分數、三個子榜單的排名方式、門檻與是否開放 */
export function IchibanSettingsPage() {
  const { seasonId, field: seasonField } = useBoardSeason();
  const remote = useResource<IchibanSettings>(seasonId ? `/staff/seasons/${seasonId}/ichiban/settings` : null);
  const [draft, setDraft] = useState<IchibanSettings | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (remote.data) setDraft(remote.data);
  }, [remote.data]);

  const save = useAction(async (next: IchibanSettings) => {
    if (!seasonId) return;
    const result = await put<IchibanSettings>(`/staff/seasons/${seasonId}/ichiban/settings`, next);
    remote.setData(result);
    setSaved(true);
    return result;
  });

  if (!seasonId) return <p className="muted">還沒有賽季。</p>;
  if (remote.loading && !draft) return <Loading label="正在載入設定" />;
  if (remote.error) return <ErrorNote message={remote.error} onRetry={remote.reload} />;
  if (!draft) return null;

  const set = (patch: Partial<IchibanSettings>) => {
    setSaved(false);
    setDraft({ ...draft, ...patch });
  };
  const setList = <L extends IchibanList>(list: L, patch: Partial<IchibanSettings[L]>) => set({ [list]: { ...draft[list], ...patch } } as Partial<IchibanSettings>);
  const dirty = JSON.stringify(draft) !== JSON.stringify(remote.data);
  const labels = draft.grades.map((g) => g.label.trim());
  const gradesValid = labels.every(Boolean) && new Set(labels).size === labels.length && draft.grades.every((g) => Number.isInteger(g.points) && g.points >= 0 && g.points <= 1000);

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save.run({ ...draft, grades: draft.grades.map((g) => ({ ...g, label: g.label.trim() })) });
      }}
    >
      <p className="muted">每個賽季的設定分開保存。修改後前台榜單會立刻依新設定重新計算，已登記的抽賞紀錄不會變動。</p>
      {seasonField}

      <section className="section">
        <h2 className="section-title">基本</h2>
        <label className="field" style={{ maxWidth: '20rem' }}>
          <span className="field-label">單抽價格（元）</span>
          <input
            className="input num"
            inputMode="numeric"
            value={String(draft.drawPrice)}
            onChange={(e) => set({ drawPrice: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
          />
          <span className="field-hint">登記時用抽數 × 單抽價格預填金額。</span>
        </label>
      </section>

      <section className="section">
        <h2 className="section-title">大賞與分數</h2>
        <p className="field-hint">列在這裡的才算「大賞」：歐洲榜依分數計算，非洲榜看有沒有中。刪掉的大賞，過去的紀錄就不再計分。</p>
        <div className={styles.gradeRows}>
          {draft.grades.map((g, i) => (
            <div key={g.key} className={styles.gradeRow}>
              <label className="field">
                <span className={i === 0 ? 'field-label' : 'visually-hidden'}>名稱</span>
                <input
                  className="input"
                  value={g.label}
                  maxLength={20}
                  required
                  onChange={(e) => set({ grades: draft.grades.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
                />
              </label>
              <label className="field">
                <span className={i === 0 ? 'field-label' : 'visually-hidden'}>分數</span>
                <input
                  className="input num"
                  inputMode="numeric"
                  value={String(g.points)}
                  onChange={(e) => set({ grades: draft.grades.map((x, j) => (j === i ? { ...x, points: Math.max(0, Math.floor(Number(e.target.value) || 0)) } : x)) })}
                />
              </label>
              <div className={styles.gradeActions}>
                <button type="button" className="btn btn-outline btn-small" disabled={i === 0} aria-label={`${g.label} 上移`} onClick={() => {
                  const next = [...draft.grades];
                  [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                  set({ grades: next });
                }}>
                  上移
                </button>
                <button type="button" className="btn btn-outline btn-small" aria-label={`移除 ${g.label}`} onClick={() => set({ grades: draft.grades.filter((_, j) => j !== i) })}>
                  移除
                </button>
              </div>
            </div>
          ))}
        </div>
        {draft.grades.length < 20 && (
          <button
            type="button"
            className="btn btn-outline btn-small"
            onClick={() => set({ grades: [...draft.grades, { key: newGradeKey(draft.grades.map((g) => g.key)), label: '', points: 1 }] })}
          >
            新增大賞
          </button>
        )}
        {!gradesValid && <p className="notice notice-error">每個大賞都要有名稱，而且不能重複；分數介於 0～1000。</p>}
      </section>

      <section className="section">
        <h2 className="section-title">子榜單</h2>
        <div className={styles.listCards}>
          {ICHIBAN_LISTS.map((list) => {
            const conf = draft[list];
            return (
              <fieldset key={list} className={styles.listCard}>
                <legend className={styles.listTitle}>{ICHIBAN_LIST_LABELS[list]}</legend>
                <p className="field-hint">{LIST_HINTS[list]}</p>
                <label className="check">
                  <input type="checkbox" checked={conf.enabled} onChange={(e) => setList(list, { enabled: e.target.checked })} />
                  在前台開放
                </label>
                <div role="radiogroup" aria-label={`${ICHIBAN_LIST_LABELS[list]}排名方式`} className="stack">
                  <span className="field-label">排名方式</span>
                  {METRIC_OPTIONS[list].map((o) => (
                    <label key={o.value} className={styles.metricOption}>
                      <span className="check">
                        <input type="radio" name={`${list}-metric`} checked={conf.metric === o.value} onChange={() => setList(list, { metric: o.value } as Partial<IchibanSettings[typeof list]>)} />
                        {o.label}
                      </span>
                      <span className="field-hint">{o.hint}</span>
                    </label>
                  ))}
                </div>
                {'minDraws' in conf && (
                  <label className="field">
                    <span className="field-label">最低抽數</span>
                    <input
                      className="input num"
                      inputMode="numeric"
                      value={String(conf.minDraws)}
                      onChange={(e) => setList(list, { minDraws: Math.max(0, Math.floor(Number(e.target.value) || 0)) } as Partial<IchibanSettings[typeof list]>)}
                    />
                    <span className="field-hint">本季累計抽數未達門檻的選手不列入，0 表示不限。</span>
                  </label>
                )}
                <div className={styles.listPreview}>
                  <span className="field-label">前台說明預覽</span>
                  <p>{conf.enabled ? ichibanNote(list, draft) : '前台不顯示這個榜單。'}</p>
                </div>
              </fieldset>
            );
          })}
        </div>
      </section>

      <div className="cluster">
        <button type="submit" className="btn" disabled={save.pending || !dirty || !gradesValid}>
          儲存設定
        </button>
        {dirty && (
          <button type="button" className="btn btn-outline btn-small" onClick={() => remote.data && setDraft(remote.data)}>
            還原
          </button>
        )}
        {saved && !dirty && (
          <span className="muted" role="status">
            已儲存
          </span>
        )}
      </div>
      {save.error && <ErrorNote message={save.error} />}
    </form>
  );
}
