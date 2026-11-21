import type { Household, HouseholdProfile } from '@funplanet/shared';
import { useState, type FormEvent } from 'react';
import { post } from '../lib/api';
import { useApp } from '../lib/app';
import { useAction } from '../lib/hooks';
import { Avatar } from './Avatar';
import { ErrorNote } from './marks';
import styles from './Household.module.css';

function acting(household: Household): HouseholdProfile | undefined {
  return household.profiles.find((p) => p.id === household.actingUserId);
}

/** 家長切到小孩身分時，每頁最上面提醒目前是誰，並可以一鍵切回 */
export function ActingBanner() {
  const { household, switchProfile } = useApp();
  const [pending, setPending] = useState(false);
  if (!household || household.actingUserId === household.accountId) return null;
  const child = acting(household);
  const self = household.profiles[0]!;
  if (!child) return null;
  return (
    <div className={styles.banner} role="status">
      <span>
        正在以 <strong>{child.displayName}</strong> 的身分操作
      </span>
      <button
        type="button"
        className={`btn-link ${styles.bannerBack}`}
        disabled={pending}
        onClick={async () => {
          setPending(true);
          await switchProfile(self.id).catch(() => setPending(false));
        }}
      >
        切回 {self.displayName}
      </button>
    </div>
  );
}

/** 「我的」頁上方的身分切換；沒有小孩時不顯示 */
export function ProfileSwitcher() {
  const { household, switchProfile } = useApp();
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!household || household.profiles.length < 2) return null;
  return (
    <div className={styles.switcher}>
      <div className={styles.switchRow} role="group" aria-label="切換身分">
        {household.profiles.map((p) => {
          const current = p.id === household.actingUserId;
          return (
            <button
              key={p.id}
              type="button"
              className={styles.switchChip}
              aria-pressed={current}
              disabled={pendingId !== null}
              onClick={async () => {
                if (current) return;
                setPendingId(p.id);
                setError(null);
                await switchProfile(p.id).catch((err: Error) => {
                  setError(err.message);
                  setPendingId(null);
                });
              }}
            >
              <Avatar src={p.avatarUrl} name={p.displayName} size={28} animated={false} />
              <span className={styles.chipName}>{p.displayName}</span>
              {p.self && <span className={styles.chipTag}>我</span>}
            </button>
          );
        })}
      </div>
      {error && <ErrorNote message={error} />}
    </div>
  );
}

/** 新增小孩帳號，建立後直接切到小孩身分 */
export function AddChildForm({ compact = false }: { compact?: boolean }) {
  const { household, switchProfile } = useApp();
  const [name, setName] = useState('');
  const create = useAction((displayName: string) => post<{ childId: number; household: Household }>('/members/me/children', { displayName }));
  if (!household) return null;
  if (household.childSlots === 0) {
    return household.profiles.length > 1 ? <p className="muted">已經達到可以管理的小孩數量上限。</p> : null;
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const result = await create.run(name.trim());
    if (result) await switchProfile(result.childId);
  };

  return (
    <form className={styles.addChild} onSubmit={submit}>
      <label className="field">
        <span className="field-label">{compact ? '小孩的選手名稱' : '新增小孩'}</span>
        <span className="field-hint">排名與賽程會公開顯示這個名稱，建議用暱稱，不要用本名。建立後可以切換成小孩，幫他報名、出示報到碼與兌換點數。</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} required placeholder="例如：小光" />
      </label>
      <button type="submit" className="btn" disabled={create.pending || !name.trim()}>
        建立並切換
      </button>
      {create.error && <ErrorNote message={create.error} />}
    </form>
  );
}

/** 「家人」分頁：每位家人的報到碼與切換按鈕 */
export function FamilyPanel() {
  const { household, switchProfile } = useApp();
  const [pendingId, setPendingId] = useState<number | null>(null);
  if (!household) return null;
  const kids = household.profiles.filter((p) => !p.self);
  return (
    <div className={styles.family}>
      {kids.length === 0 ? (
        <p className="muted">幫小孩建立帳號後，可以用這個登入切換成小孩幫他報名。小孩有自己的選手編號、戰績與點數。</p>
      ) : (
        <ul className={styles.familyList}>
          {household.profiles.map((p) => {
            const current = p.id === household.actingUserId;
            return (
              <li key={p.id} className={styles.familyItem}>
                {/* 家長自己沒有選手資料時不需要報到碼 */}
                {p.profileComplete ? (
                  <img className={styles.familyQr} src={`/api/members/me/household/${p.id}/qr`} alt={`${p.displayName} 的報到碼`} width={112} height={112} loading="lazy" />
                ) : (
                  <span className={styles.familyQrEmpty}>未填選手資料</span>
                )}
                <div className={styles.familyText}>
                  <p className={styles.familyName}>
                    {p.displayName}
                    {p.self && <span className={styles.chipTag}>我</span>}
                  </p>
                  <p className="num muted">選手編號 {p.memberNo}</p>
                  <p className="num muted">{p.pointBalance.toLocaleString('zh-TW')} 點</p>
                  {current ? (
                    <p className={styles.familyCurrent}>目前身分</p>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-outline btn-small"
                      disabled={pendingId !== null}
                      onClick={async () => {
                        setPendingId(p.id);
                        await switchProfile(p.id).catch(() => setPendingId(null));
                      }}
                    >
                      切換成{p.self ? '自己' : p.displayName}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <AddChildForm />
    </div>
  );
}
