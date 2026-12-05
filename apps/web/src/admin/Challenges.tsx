import {
  CHALLENGE_ROLE_LABELS,
  CHALLENGE_ROLES,
  CHALLENGE_FEE_MAX,
  CHALLENGE_TITLE_MAX,
  DECORATION_KIND_LABELS,
  KEEPER_UNDO_MINUTES,
  STAFF_ROLE_LABELS,
  type AvatarFrameConfig,
  type ChallengeRecordResult,
  type ChallengeRole,
  type CustomTitleConfig,
  type DecorationKind,
  type RankingBarConfig,
  type StaffChallenge,
  type StaffChallengeAttempt,
  type StaffChallengeMilestone,
  type StaffChallengePlayer,
  type StaffProduct,
  type StaffRole,
} from '@funplanet/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { NavLink, Outlet } from 'react-router';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorNote, Loading } from '../components/marks';
import { api, del, patch, post, put } from '../lib/api';
import { formatDate, formatDateTime, formatTime, fromLocalInput, toLocalInput } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './Challenges.module.css';
import adminStyles from './admin.module.css';
import { useStaff } from './staff';
import { PlayerFinder } from './StaffBoards';

const roleName = (c: { role: ChallengeRole; name: string }) => `${CHALLENGE_ROLE_LABELS[c.role]}・${c.name}`;
const rate = (wins: number, losses: number) => (wins + losses > 0 ? `${Math.round((wins * 100) / (wins + losses))}%` : '—');

/** /admin/challenges：頁首與「登記勝負」「挑戰設定」兩個頁籤 */
export function ChallengesAdmin() {
  const { can } = useStaff();
  return (
    <div className="page-wide">
      <h1 className="page-title">館主挑戰</h1>
      <nav className="tabs" aria-label="館主挑戰">
        <NavLink to="/admin/challenges" end className="tab">
          登記勝負
        </NavLink>
        {can('admin') && (
          <NavLink to="/admin/challenges/settings" className="tab">
            挑戰設定
          </NavLink>
        )}
      </nav>
      <Outlet />
    </div>
  );
}

/* ---------- 登記勝負 ---------- */

function Track({ milestones, wins, claimed }: { milestones: StaffChallengeMilestone[]; wins: number; claimed: number[] }) {
  const shown = milestones.filter((m) => !m.disabled);
  if (shown.length === 0) return null;
  const max = shown.at(-1)!.wins;
  const pct = (n: number) => `${(Math.min(n, max) / max) * 100}%`;
  return (
    <div className={styles.track} role="img" aria-label={`勝場進度 ${wins}／${max}`}>
      <div className={styles.fill} style={{ width: pct(wins) }} />
      {shown.map((m) => (
        <span key={m.id}>
          <span className={styles.mark} data-done={claimed.includes(m.id) ? '' : undefined} style={{ left: pct(m.wins) }} />
          <span className={`${styles.markLabel} num`} style={{ left: pct(m.wins) }}>
            {m.wins}
          </span>
        </span>
      ))}
    </div>
  );
}

function rewardsNote(a: StaffChallengeAttempt) {
  return a.rewards.length > 0 ? `・發出 ${a.rewards.map((r) => `${r.wins} 勝獎勵：${r.label}`).join('；')}` : '';
}

export function ChallengeRecord() {
  const { me, can } = useStaff();
  const keeperOnly = !can('staff');
  // 館主只能刪除自己剛登記的紀錄；工作人員以上都可以刪
  const canRemove = (a: StaffChallengeAttempt) => !keeperOnly || (a.staffId === me.id && Date.now() - Date.parse(a.createdAt) < KEEPER_UNDO_MINUTES * 60 * 1000);
  const challenges = useResource<StaffChallenge[]>('/staff/challenges');
  const open = (challenges.data ?? []).filter((c) => c.active && (!c.startsAt || Date.parse(c.startsAt) <= Date.now()) && (!c.endsAt || Date.now() < Date.parse(c.endsAt)));
  const [picked, setPicked] = useState<number | null>(null);
  const current = open.find((c) => c.id === picked) ?? open[0] ?? null;
  const [userId, setUserId] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const player = useResource<StaffChallengePlayer>(current && userId ? `/staff/challenges/${current.id}/players/${userId}` : null);
  const recent = useResource<StaffChallengeAttempt[]>(current ? `/staff/challenges/${current.id}/attempts` : null);
  const record = useAction((won: boolean) => post<ChallengeRecordResult>(`/staff/challenges/${current!.id}/attempts`, { userId, won, note }));
  const remove = useAction((id: number) => del<unknown>(`/staff/challenge-attempts/${id}`));
  const [confirming, setConfirming] = useState<StaffChallengeAttempt | null>(null);

  useEffect(() => {
    setDone(null);
  }, [current?.id, userId]);

  if (challenges.loading && !challenges.data) return <Loading label="正在載入挑戰" />;
  if (challenges.error) return <ErrorNote message={challenges.error} onRetry={challenges.reload} />;
  if (!current)
    return (
      <p className="notice" style={{ marginTop: 'var(--space-5)' }}>
        {keeperOnly ? '你負責的挑戰目前沒有開放。挑戰的啟用與期間由管理員設定。' : '目前沒有開放中的挑戰。請管理員到「挑戰設定」新增或啟用挑戰。'}
      </p>
    );

  const p = player.data;
  const submit = async (won: boolean) => {
    const r = await record.run(won);
    if (!r) return;
    const gifts = r.attempt.rewards.map((g) => g.label).join('、');
    setDone(
      won
        ? `已登記 ${r.attempt.userName} 第 ${r.progress.wins} 勝${gifts ? `，已發出 ${gifts}` : ''}。`
        : `已登記 ${r.attempt.userName} 敗場，目前 ${r.progress.wins} 勝 ${r.progress.losses} 敗。`,
    );
    setNote('');
    await Promise.all([player.reload(), recent.reload(), challenges.reload()]);
  };

  return (
    <>
      {open.length > 1 && (
        <div className="cluster" role="group" aria-label="選擇挑戰" style={{ marginTop: 'var(--space-5)' }}>
          {open.map((c) => (
            <button key={c.id} type="button" className={c.id === current.id ? 'btn' : 'btn btn-outline'} aria-pressed={c.id === current.id} onClick={() => setPicked(c.id)}>
              {roleName(c)}
            </button>
          ))}
        </div>
      )}
      <div className={styles.layout}>
        <div className="stack">
          <PlayerFinder paused={false} onPick={(pl) => setUserId(pl.id)} />
          {done && (
            <p className="notice" role="status">
              {done}
            </p>
          )}
          {userId && player.loading && !p && <Loading label="正在載入選手紀錄" />}
          {player.error && <ErrorNote message={player.error} onRetry={player.reload} />}
          {p && (
            <section className={styles.panel} aria-label={`${p.user.displayName}的挑戰`}>
              <div className={styles.panelHead}>
                <h2>
                  {p.user.displayName}{' '}
                  <span className="muted num">
                    {p.user.memberNo}
                    {p.user.teamName ? `・${p.user.teamName}` : ''}
                  </span>
                </h2>
                <span className="muted">{p.progress.rank !== null ? `挑戰榜第 ${p.progress.rank} 名` : '還沒挑戰過'}</span>
              </div>
              <div className={adminStyles.counts}>
                <div className={adminStyles.count}>
                  <span className={`${adminStyles.countValue} ${styles.gold} num`}>{p.progress.wins}</span>
                  <span className={adminStyles.countLabel}>勝</span>
                </div>
                <div className={adminStyles.count}>
                  <span className={`${adminStyles.countValue} num`}>{p.progress.losses}</span>
                  <span className={adminStyles.countLabel}>敗</span>
                </div>
                <div className={adminStyles.count}>
                  <span className={`${adminStyles.countValue} num`}>{p.progress.wins + p.progress.losses}</span>
                  <span className={adminStyles.countLabel}>挑戰</span>
                </div>
                <div className={adminStyles.count}>
                  <span className={`${adminStyles.countValue} num`}>{rate(p.progress.wins, p.progress.losses)}</span>
                  <span className={adminStyles.countLabel}>勝率</span>
                </div>
              </div>
              <Track milestones={current.milestones} wins={p.progress.wins} claimed={p.progress.claimedMilestoneIds} />
              <label className="field">
                <span className="field-label">備註（選填）</span>
                <input className="input" value={note} maxLength={100} placeholder="例如：用了新的陀螺" onChange={(e) => setNote(e.target.value)} />
              </label>
              <div className={styles.bigButtons}>
                <button type="button" className="btn" disabled={record.pending} onClick={() => void submit(true)}>
                  {record.pending ? '登記中…' : '登記勝場'}
                </button>
                <button type="button" className="btn btn-outline" disabled={record.pending} onClick={() => void submit(false)}>
                  登記敗場
                </button>
              </div>
              {record.error && <ErrorNote message={record.error} />}
              <p className={styles.hint}>
                {p.nextWinRewards.length > 0 ? (
                  <>
                    這一勝會達到 <strong className="num">{p.progress.wins + 1} 勝</strong>，送出後立刻發出：{p.nextWinRewards.map((r) => r.label).join('、')}。
                  </>
                ) : (
                  (() => {
                    const next = current.milestones.find((m) => !m.disabled && !p.progress.claimedMilestoneIds.includes(m.id));
                    return next ? (
                      <>
                        再勝 <span className="num">{next.wins - p.progress.wins}</span> 場達到 <strong className="num">{next.wins} 勝</strong>，會自動發出獎勵。
                      </>
                    ) : (
                      '這位選手已經領完所有里程碑獎勵，之後的勝場只會計入挑戰榜。'
                    );
                  })()
                )}
              </p>
            </section>
          )}
        </div>
        <div className="stack">
          {p && (
            <section>
              <h2 className="section-title">{p.user.displayName}的紀錄</h2>
              {p.attempts.length === 0 ? (
                <p className="muted">還沒有紀錄。</p>
              ) : (
                <table className="table table-stack">
                  <thead>
                    <tr>
                      <th>時間</th>
                      <th>結果</th>
                      <th>登記人</th>
                      <th aria-label="操作" />
                    </tr>
                  </thead>
                  <tbody>
                    {p.attempts.map((a) => (
                      <tr key={a.id}>
                        <td data-label="時間" className="num">
                          {formatDateTime(a.createdAt)}
                        </td>
                        <td data-label="結果">
                          {a.won ? <span className={styles.gold}>勝</span> : '敗'}
                          {rewardsNote(a)}
                          {a.note && <div className="muted">{a.note}</div>}
                        </td>
                        <td data-label="登記人">{a.staffName}</td>
                        <td>
                          {canRemove(a) && (
                            <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirming(a)}>
                              刪除
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <ConfirmDialog
                open={confirming !== null}
                title="刪除挑戰紀錄"
                confirmLabel="刪除這筆紀錄"
                pendingLabel="刪除中…"
                pending={remove.pending}
                error={remove.error}
                onClose={() => setConfirming(null)}
                onConfirm={async () => {
                  const a = confirming!;
                  if (!(await remove.run(a.id))) return;
                  setConfirming(null);
                  setDone(`已刪除 ${a.userName} ${formatDateTime(a.createdAt)} 的${a.won ? '勝場' : '敗場'}紀錄。`);
                  await Promise.all([player.reload(), recent.reload()]);
                }}
              >
                {confirming && `${confirming.userName} ${formatDateTime(confirming.createdAt)} 的${confirming.won ? '勝場' : '敗場'}。`}
                {confirming?.rewards.length ? '這筆發出的獎勵不會收回，之後再達到同一門檻也不會重發。' : ''}
              </ConfirmDialog>
              <p className="field-hint">
                刪除記錯的紀錄不會收回已發出的獎勵；之後再達到同一門檻也不會重發。
                {keeperOnly && `館主只能刪除自己在 ${KEEPER_UNDO_MINUTES} 分鐘內登記的紀錄，更早的請洽工作人員。`}
              </p>
            </section>
          )}
          <section>
            <h2 className="section-title">剛剛登記的</h2>
            {recent.data?.length === 0 && <p className="muted">這個挑戰還沒有登記紀錄。</p>}
            {recent.data && recent.data.length > 0 && (
              <table className="table table-stack">
                <tbody>
                  {recent.data.map((a) => (
                    <tr key={a.id}>
                      <td data-label="時間" className="num">
                        {formatTime(a.createdAt)}
                      </td>
                      <td data-label="選手">
                        <button type="button" className={styles.nameButton} onClick={() => setUserId(a.userId)}>
                          {a.userName}
                        </button>
                      </td>
                      <td data-label="結果">
                        {a.won ? <span className={styles.gold}>勝</span> : '敗'}
                        {rewardsNote(a)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

/* ---------- 挑戰設定 ---------- */

interface Draft {
  role: ChallengeRole;
  name: string;
  description: string;
  startsAt: string;
  endsAt: string;
  active: boolean;
  showOnPlayer: boolean;
  /** 是否收報名費；不收時送出 0 */
  hasFee: boolean;
  entryFee: string;
}

const EMPTY: Draft = { role: 'gym', name: '', description: '', startsAt: '', endsAt: '', active: true, showOnPlayer: true, hasFee: false, entryFee: '' };

const toDraft = (c: StaffChallenge): Draft => ({
  role: c.role,
  name: c.name,
  description: c.description,
  startsAt: toLocalInput(c.startsAt),
  endsAt: toLocalInput(c.endsAt),
  active: c.active,
  showOnPlayer: c.showOnPlayer,
  hasFee: c.entryFee > 0,
  entryFee: c.entryFee > 0 ? String(c.entryFee) : '',
});

function status(c: StaffChallenge): string {
  if (!c.active) return '停用';
  if (c.endsAt && Date.parse(c.endsAt) <= Date.now()) return '已結束';
  if (c.startsAt && Date.parse(c.startsAt) > Date.now()) return '尚未開始';
  return '啟用';
}

export interface DecorationChoice {
  value: string;
  kind: DecorationKind;
  id: string;
  label: string;
}

/** 獎勵可以選的裝飾與實體商品；簽到表的獎勵設定也共用 */
export function useRewardChoices() {
  const decorations = useResource<{ frames: AvatarFrameConfig[]; titles: CustomTitleConfig[]; bars: RankingBarConfig[] }>('/staff/product-decorations');
  const products = useResource<StaffProduct[]>('/staff/products');
  const choices: DecorationChoice[] = [
    ...(decorations.data?.frames ?? []).filter((f) => f.enabled).map((f) => ({ kind: 'avatarFrame' as const, id: f.id, name: f.name })),
    ...(decorations.data?.titles ?? []).filter((f) => f.enabled).map((f) => ({ kind: 'customTitle' as const, id: f.id, name: f.name })),
    ...(decorations.data?.bars ?? []).filter((f) => f.enabled).map((f) => ({ kind: 'rankingBar' as const, id: f.id, name: f.name })),
  ].map((d) => ({ value: `${d.kind}:${d.id}`, kind: d.kind, id: d.id, label: `${DECORATION_KIND_LABELS[d.kind]}｜${d.name}` }));
  const physical = (products.data ?? []).filter((p) => !p.avatarFrameId && !p.customTitleId && !p.rankingBarId);
  return { decorations: choices, products: physical, error: decorations.error ?? products.error };
}

interface MileDraft {
  wins: string;
  points: string;
  decoration: string;
  productId: string;
  titleName: string;
}

const mileDraft = (m?: StaffChallengeMilestone): MileDraft => ({
  wins: m ? String(m.wins) : '',
  points: m && m.points > 0 ? String(m.points) : '',
  decoration: m?.decoration ? `${m.decoration.kind}:${m.decoration.id}` : '',
  productId: m?.product ? String(m.product.id) : '',
  titleName: m?.titleName ?? '',
});

function milePayload(d: MileDraft, choices: DecorationChoice[]) {
  const deco = choices.find((c) => c.value === d.decoration);
  const [kind, ...rest] = d.decoration.split(':');
  return {
    wins: Number(d.wins),
    points: d.points.trim() === '' ? 0 : Number(d.points),
    decoration: deco ? { kind: deco.kind, id: deco.id } : d.decoration ? { kind: kind as DecorationKind, id: rest.join(':') } : null,
    productId: d.productId ? Number(d.productId) : null,
    titleName: d.titleName.trim() || null,
  };
}

function MilestoneRow({
  challengeId,
  m,
  rewards,
  onSaved,
}: {
  challengeId: number;
  m: StaffChallengeMilestone | null;
  rewards: ReturnType<typeof useRewardChoices>;
  onSaved: (c: StaffChallenge) => void;
}) {
  const [d, setD] = useState<MileDraft>(mileDraft(m ?? undefined));
  const locked = Boolean(m && m.holders > 0);
  const base = `/staff/challenges/${challengeId}/milestones`;
  const save = useAction(async () =>
    // 已經有人領過的里程碑只能改成就稱號
    m ? patch<StaffChallenge>(`${base}/${m.id}`, locked ? { titleName: d.titleName.trim() || null } : milePayload(d, rewards.decorations)) : post<StaffChallenge>(base, milePayload(d, rewards.decorations)),
  );
  const toggle = useAction(() => patch<StaffChallenge>(`${base}/${m!.id}`, { disabled: !m!.disabled }));
  const remove = useAction(() => del<StaffChallenge>(`${base}/${m!.id}`));
  const [confirming, setConfirming] = useState(false);
  const set = (p: Partial<MileDraft>) => setD((x) => ({ ...x, ...p }));
  const dirty = JSON.stringify(d) !== JSON.stringify(mileDraft(m ?? undefined));
  // 裝飾停用後不在選單裡；仍保留目前設定的那一個
  const currentDeco = m?.decoration && !rewards.decorations.some((c) => c.value === d.decoration) && d.decoration === `${m.decoration.kind}:${m.decoration.id}`;
  const error = save.error ?? toggle.error ?? remove.error;
  return (
    <tr data-disabled={m?.disabled ? '' : undefined}>
      <td data-label="勝場">
        <input className="input num" inputMode="numeric" aria-label="勝場門檻" value={d.wins} disabled={locked} required onChange={(e) => set({ wins: e.target.value })} />
      </td>
      <td data-label="點數">
        <input className="input num" inputMode="numeric" aria-label="點數" value={d.points} disabled={locked} placeholder="0" onChange={(e) => set({ points: e.target.value })} />
      </td>
      <td data-label="裝飾">
        <select className="select" aria-label="裝飾" value={d.decoration} disabled={locked} onChange={(e) => set({ decoration: e.target.value })}>
          <option value="">不給</option>
          {currentDeco && <option value={d.decoration}>{`${DECORATION_KIND_LABELS[m!.decoration!.kind]}｜${m!.decoration!.name}（已停用）`}</option>}
          {rewards.decorations.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </td>
      <td data-label="實體兌換券">
        <select className="select" aria-label="實體兌換券" value={d.productId} disabled={locked} onChange={(e) => set({ productId: e.target.value })}>
          <option value="">不給</option>
          {rewards.products.map((p) => (
            <option key={p.id} value={String(p.id)}>
              {p.name}
              {p.stock !== null ? `（庫存 ${p.stock}）` : ''}
            </option>
          ))}
        </select>
      </td>
      <td data-label="成就稱號">
        <input
          className="input"
          aria-label="成就稱號"
          value={d.titleName}
          maxLength={CHALLENGE_TITLE_MAX}
          placeholder="不給"
          title={locked && m?.titleName ? '已經有人取得，只能改名，不能拿掉' : locked ? '加上後會補發給已經達標的選手' : undefined}
          onChange={(e) => set({ titleName: e.target.value })}
        />
      </td>
      <td data-label="已發" className="num">
        {m ? m.holders : '—'}
        {m?.disabled && <div className="muted">已停用</div>}
      </td>
      <td>
        <div className="cluster">
          {(dirty || !m) && (
            <button
              type="button"
              className="btn btn-small"
              disabled={save.pending}
              onClick={async () => {
                const c = await save.run();
                if (!c) return;
                if (!m) setD(mileDraft());
                onSaved(c);
              }}
            >
              {save.pending ? '儲存中…' : m ? '儲存' : '新增里程碑'}
            </button>
          )}
          {m && locked && (
            <button
              type="button"
              className="btn btn-outline btn-small"
              disabled={toggle.pending}
              onClick={async () => {
                const c = await toggle.run();
                if (c) onSaved(c);
              }}
            >
              {m.disabled ? '重新啟用' : '停用'}
            </button>
          )}
          {m && !locked && (
            <button
              type="button"
              className="btn btn-outline btn-small"
              disabled={remove.pending}
              onClick={() => setConfirming(true)}
            >
              移除
            </button>
          )}
        </div>
        {error && !confirming && <ErrorNote message={error} />}
        {m && (
          <ConfirmDialog
            open={confirming}
            title={`移除 ${m.wins} 勝的里程碑`}
            confirmLabel="移除這個里程碑"
            pendingLabel="移除中…"
            pending={remove.pending}
            error={remove.error}
            onClose={() => setConfirming(false)}
            onConfirm={async () => {
              const c = await remove.run();
              if (!c) return;
              setConfirming(false);
              onSaved(c);
            }}
          >
            還沒有人領過這個里程碑，移除後選手端不再顯示。
          </ConfirmDialog>
        )}
      </td>
    </tr>
  );
}

interface Account {
  id: number;
  displayName: string;
  username: string;
  role: StaffRole;
  active: boolean;
}

/** 指定館主帳號：被指定的裁判可以登記這個挑戰的勝負；工作人員以上本來就能登記所有挑戰 */
function KeeperEditor({ challenge, onSaved }: { challenge: StaffChallenge; onSaved: (c: StaffChallenge) => void }) {
  const accounts = useResource<Account[]>('/staff/accounts');
  const [adding, setAdding] = useState('');
  const save = useAction((staffIds: number[]) => put<StaffChallenge>(`/staff/challenges/${challenge.id}/keepers`, { staffIds }));
  const current = challenge.keepers.map((k) => k.staffId);
  const choices = (accounts.data ?? []).filter((a) => a.active && !current.includes(a.id));
  const update = async (staffIds: number[]) => {
    const c = await save.run(staffIds);
    if (c) {
      setAdding('');
      onSaved(c);
    }
  };
  return (
    <>
      <h3 className={styles.subTitle}>館主帳號</h3>
      <p className="section-note">
        被指定的帳號可以在工作台登記這個挑戰的勝負，看不到其他挑戰，也不能改設定。館主會員要先到「會員清單」設為工作人員，權限選「館主」（只能登記被指定的挑戰），才會出現在選單裡。
      </p>
      {challenge.keepers.length === 0 ? (
        <p className="muted">還沒有指定館主帳號，目前只有工作人員能登記。</p>
      ) : (
        <ul className={styles.keeperList}>
          {challenge.keepers.map((k) => (
            <li key={k.staffId}>
              <span>
                {k.displayName} <span className="muted">{STAFF_ROLE_LABELS[k.role]}</span>
              </span>
              <button type="button" className="btn btn-outline btn-small" disabled={save.pending} onClick={() => void update(current.filter((id) => id !== k.staffId))}>
                移除
              </button>
            </li>
          ))}
        </ul>
      )}
      {accounts.error && <ErrorNote message={accounts.error} onRetry={accounts.reload} />}
      <div className="cluster" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '1 1 14rem' }}>
          <span className="field-label">加入館主帳號</span>
          <select className="select" value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">選擇工作人員帳號</option>
            {choices.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.displayName}（{a.username}・{STAFF_ROLE_LABELS[a.role]}）
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-outline" disabled={!adding || save.pending} onClick={() => void update([...current, Number(adding)])}>
          {save.pending ? '儲存中…' : '加入館主'}
        </button>
      </div>
      {save.error && <ErrorNote message={save.error} />}
    </>
  );
}

function ChallengeForm({ editing, onSaved, onCancel }: { editing: StaffChallenge | null; onSaved: (c: StaffChallenge) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<Draft>(editing ? toDraft(editing) : EMPTY);
  const [file, setFile] = useState<File | null>(null);
  const set = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const save = useAction(async () => {
    const { hasFee, entryFee, ...rest } = draft;
    const body = { ...rest, startsAt: fromLocalInput(draft.startsAt), endsAt: fromLocalInput(draft.endsAt), entryFee: hasFee ? Number(entryFee) : 0 };
    const saved = editing ? await patch<StaffChallenge>(`/staff/challenges/${editing.id}`, body) : await post<StaffChallenge>('/staff/challenges', body);
    if (!file) return saved;
    const form = new FormData();
    form.append('image', file);
    return api<StaffChallenge>(`/staff/challenges/${saved.id}/image`, { method: 'POST', body: form });
  });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const c = await save.run();
    if (c) {
      setFile(null);
      onSaved(c);
    }
  };
  return (
    <form className="form-grid" onSubmit={submit}>
      <div className="cluster">
        <label className="field">
          <span className="field-label">角色</span>
          <select className="select" value={draft.role} onChange={(e) => set({ role: e.target.value as ChallengeRole })}>
            {CHALLENGE_ROLES.map((r) => (
              <option key={r} value={r}>
                {CHALLENGE_ROLE_LABELS[r]}
              </option>
            ))}
          </select>
        </label>
        <label className="field" style={{ flex: '1 1 12rem' }}>
          <span className="field-label">名稱</span>
          <input className="input" value={draft.name} required maxLength={20} placeholder="例如：阿傑" onChange={(e) => set({ name: e.target.value })} />
        </label>
      </div>
      <label className="field">
        <span className="field-label">圖片</span>
        {editing?.imageUrl && <img src={editing.imageUrl} alt={`${roleName(editing)}目前的圖片`} className={styles.preview} />}
        <input className="input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <span className="field-hint">PNG、JPG 或 WebP，2MB 以內；沒有圖片時用一個字代替。</span>
      </label>
      <label className="field">
        <span className="field-label">說明</span>
        <textarea className="textarea" value={draft.description} maxLength={300} rows={3} onChange={(e) => set({ description: e.target.value })} />
      </label>
      <div className="cluster">
        <label className="field">
          <span className="field-label">開始</span>
          <input className="input" type="datetime-local" value={draft.startsAt} onChange={(e) => set({ startsAt: e.target.value })} />
          <span className="field-hint">不填表示立即開始</span>
        </label>
        <label className="field">
          <span className="field-label">結束</span>
          <input className="input" type="datetime-local" value={draft.endsAt} onChange={(e) => set({ endsAt: e.target.value })} />
          <span className="field-hint">不填表示常駐；魔王填了結束時間會顯示「限時登場」</span>
        </label>
      </div>
      <div className="cluster">
        <label className="check">
          <input type="checkbox" checked={draft.hasFee} onChange={(e) => set({ hasFee: e.target.checked })} /> 收報名費
        </label>
        {draft.hasFee && (
          <label className="field">
            <span className="field-label">報名費（元）</span>
            <input
              className="input num"
              type="number"
              inputMode="numeric"
              min={1}
              max={CHALLENGE_FEE_MAX}
              step={1}
              required
              value={draft.entryFee}
              onChange={(e) => set({ entryFee: e.target.value })}
            />
            <span className="field-hint">挑戰一次收的金額，現場收取；選手端挑戰卡片會顯示。</span>
          </label>
        )}
      </div>
      <div className="cluster">
        <label className="check">
          <input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} /> 啟用（可以登記）
        </label>
        <label className="check">
          <input type="checkbox" checked={draft.showOnPlayer} onChange={(e) => set({ showOnPlayer: e.target.checked })} /> 顯示在選手頁
        </label>
      </div>
      {save.error && <ErrorNote message={save.error} />}
      <div className="cluster">
        <button type="submit" className="btn" disabled={save.pending}>
          {save.pending ? '儲存中…' : editing ? '儲存變更' : '新增挑戰'}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  );
}

export function ChallengeSettings() {
  const list = useResource<StaffChallenge[]>('/staff/challenges');
  const [selected, setSelected] = useState<number | 'new' | null>(null);
  const rewards = useRewardChoices();
  const remove = useAction(async (id: number) => {
    await del(`/staff/challenges/${id}`);
    return true;
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const editing = typeof selected === 'number' ? (list.data?.find((c) => c.id === selected) ?? null) : null;
  // 清單照後台排好的順序；新增的挑戰排在最後
  const replace = (c: StaffChallenge) => {
    const current = list.data ?? [];
    list.setData(current.some((x) => x.id === c.id) ? current.map((x) => (x.id === c.id ? c : x)) : [...current, c]);
    setSelected(c.id);
  };
  const reorder = useAction(async (ids: number[]) => {
    list.setData(await put<StaffChallenge[]>('/staff/challenges/order', { ids }));
    return true;
  });
  const move = (index: number, delta: -1 | 1) => {
    const ids = (list.data ?? []).map((c) => c.id);
    const to = index + delta;
    if (to < 0 || to >= ids.length) return;
    [ids[index], ids[to]] = [ids[to]!, ids[index]!];
    void reorder.run(ids);
  };

  if (list.loading && !list.data) return <Loading label="正在載入挑戰" />;
  if (list.error) return <ErrorNote message={list.error} onRetry={list.reload} />;

  return (
    <div className={styles.settings}>
      <section>
        <div className={styles.listHead}>
          <h2 className="section-title">挑戰</h2>
          <button type="button" className="btn btn-outline btn-small" onClick={() => setSelected('new')}>
            新增挑戰
          </button>
        </div>
        {list.data?.length === 0 && <p className="muted">還沒有挑戰。按「新增挑戰」設定第一位館主。</p>}
        {(list.data?.length ?? 0) > 1 && <p className="field-hint">選手端的挑戰列表照這個順序顯示，用右邊的箭頭調整；停用或不在期間內的挑戰不會出現在選手端。</p>}
        {reorder.error && <ErrorNote message={reorder.error} onRetry={list.reload} />}
        <ul className={styles.challengeList}>
          {list.data?.map((c, i) => (
            <li key={c.id} className={styles.challengeRow}>
              <button type="button" className={styles.challengeItem} aria-current={c.id === selected ? 'true' : undefined} onClick={() => setSelected(c.id)}>
                <span>
                  <strong>{roleName(c)}</strong>
                  <span className="muted">
                    {c.endsAt ? `到 ${formatDate(c.endsAt)}・` : ''}
                    {c.challengers} 人挑戰・{c.milestones.filter((m) => !m.disabled).length} 個里程碑
                  </span>
                </span>
                <span className="muted">{status(c)}</span>
              </button>
              {list.data!.length > 1 && (
                <span className={styles.orderBtns}>
                  <button type="button" className={styles.orderBtn} aria-label={`把「${roleName(c)}」往上移`} disabled={i === 0 || reorder.pending} onClick={() => move(i, -1)}>
                    ↑
                  </button>
                  <button
                    type="button"
                    className={styles.orderBtn}
                    aria-label={`把「${roleName(c)}」往下移`}
                    disabled={i === list.data!.length - 1 || reorder.pending}
                    onClick={() => move(i, 1)}
                  >
                    ↓
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className={styles.panel}>
        {selected === null && <p className="muted">從左側選一個挑戰編輯，或新增挑戰。</p>}
        {selected === 'new' && (
          <>
            <h2 className="section-title">新增挑戰</h2>
            <ChallengeForm key="new" editing={null} onSaved={replace} onCancel={() => setSelected(null)} />
          </>
        )}
        {editing && (
          <>
            <h2 className="section-title">編輯「{roleName(editing)}」</h2>
            <ChallengeForm key={editing.id} editing={editing} onSaved={replace} onCancel={() => setSelected(null)} />
            <KeeperEditor challenge={editing} onSaved={replace} />
            <h3 className={styles.subTitle}>里程碑</h3>
            <p className="section-note">勝場達到門檻時自動發放，每人每個里程碑只領一次。點數、裝飾、實體兌換券、成就稱號可以同時給，至少填一項。成就稱號會列在選手稱號頁的「館主」分類，可以和其他成就稱號一樣配戴。</p>
            {rewards.error && <ErrorNote message={rewards.error} />}
            <div className="table-scroll">
              <table className={`table table-stack ${styles.mileTable}`}>
                <thead>
                  <tr>
                    <th>勝場</th>
                    <th>點數</th>
                    <th>裝飾</th>
                    <th>實體兌換券</th>
                    <th>成就稱號</th>
                    <th>已發</th>
                    <th aria-label="操作" />
                  </tr>
                </thead>
                <tbody>
                  {editing.milestones.map((m) => (
                    <MilestoneRow key={`${m.id}:${m.holders}:${m.disabled}:${m.wins}`} challengeId={editing.id} m={m} rewards={rewards} onSaved={replace} />
                  ))}
                  <MilestoneRow key={`new:${editing.milestones.length}`} challengeId={editing.id} m={null} rewards={rewards} onSaved={replace} />
                </tbody>
              </table>
            </div>
            <p className="field-hint">已經有人領過的里程碑不能改門檻與獎勵，只能停用，或加上、改名成就稱號（加上時會補發給已經達標的選手，加上後不能拿掉）；新增的里程碑，已經超過門檻的選手會在下次登記勝場時補發。</p>
            <div className={styles.danger}>
              <button
                type="button"
                className="btn btn-outline btn-small"
                disabled={remove.pending}
                onClick={() => setConfirmDelete(true)}
              >
                刪除這個挑戰
              </button>
            </div>
            <ConfirmDialog
              open={confirmDelete}
              title={`刪除「${roleName(editing)}」`}
              confirmLabel="刪除這個挑戰"
              pendingLabel="刪除中…"
              pending={remove.pending}
              error={remove.error}
              onClose={() => setConfirmDelete(false)}
              onConfirm={async () => {
                if (!(await remove.run(editing.id))) return;
                setConfirmDelete(false);
                setSelected(null);
                await list.reload();
              }}
            >
              選手端不再顯示這個挑戰；已發出的點數、裝飾與兌換券不收回。只是暫時不開放的話，取消「啟用」就好。
            </ConfirmDialog>
          </>
        )}
      </section>
    </div>
  );
}
