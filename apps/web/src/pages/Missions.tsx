import type { ShopOverview } from '@funplanet/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { MISSION_CATEGORIES, MissionList, missionCategory, type MissionCategory } from '../components/MissionList';
import { ErrorNote, Loading } from '../components/marks';
import { useApp } from '../lib/app';
import { useResource } from '../lib/hooks';
import styles from './Missions.module.css';

export function MissionsPage() {
  const { member, memberLoading } = useApp();
  const missions = useResource<ShopOverview>(memberLoading ? null : `/members/shop${member ? `?u=${member.id}` : ''}`);
  const balance = missions.data?.signedIn ? missions.data.balance : member?.pointBalance;
  const [category, setCategory] = useState<MissionCategory | 'all'>('all');
  const all = missions.data?.missions ?? [];
  const inCategory = all.filter((m) => category === 'all' || missionCategory(m) === category);
  // 做完的任務從「目前任務」移到下面的「已完成」；分類同時套用在兩區
  const open = inCategory.filter((m) => !m.completed);
  const done = inCategory.filter((m) => m.completed);
  const label = category === 'all' ? '' : MISSION_CATEGORIES.find((c) => c.value === category)!.label;

  return (
    <div className="page">
      <h1 className="page-title">任務</h1>
      <p className="page-lede">參加比賽、完成任務就能累積點數，到點數商城兌換實體商品或個人裝飾。</p>
      <section className={styles.wallet} aria-label="我的點數">
        <div className={styles.balance}>
          <h2 className={styles.balanceLabel}>目前持有點數</h2>
          {memberLoading ? <p role="status">正在載入點數…</p> : member ? (
            <p className={styles.balanceAmount}><strong className="num">{balance?.toLocaleString('zh-TW')}</strong><span>點</span></p>
          ) : <p className={styles.signedOut}>登入後查看你的點數</p>}
          <p className={styles.hint}>完成任務累積，可在點數商城兌換商品。</p>
        </div>
        <div className={styles.actions}>
          <Link to={member ? '/shop/claim' : '/account?next=/missions'} className="btn">
            {member ? '掃描 QR code 領點數' : '登入後領取任務點數'}
          </Link>
          <Link to="/shop" className="btn btn-outline">前往點數商城</Link>
        </div>
      </section>
      {missions.loading && !missions.data && <Loading label="正在載入任務" />}
      {missions.error && <ErrorNote message={missions.error} onRetry={missions.reload} />}
      {all.length > 0 && (
        <div className={styles.filters} role="group" aria-label="任務分類">
          {[{ value: 'all' as const, label: '全部' }, ...MISSION_CATEGORIES].map((c) => (
            <button
              key={c.value}
              type="button"
              className={styles.filter}
              aria-pressed={category === c.value}
              aria-controls="missions-results"
              onClick={() => setCategory(c.value)}
            >
              <span>{c.label}</span>
              <span className={`${styles.filterCount} num`}>{all.filter((m) => c.value === 'all' || missionCategory(m) === c.value).length}</span>
            </button>
          ))}
        </div>
      )}
      <div id="missions-results">
        {missions.data && (
          <section className="section" aria-labelledby="missions-heading">
            <div className={styles.sectionHeading}>
              <h2 id="missions-heading">目前任務</h2>
              <span>{open.length} 個任務</span>
            </div>
            {open.length > 0 ? (
              <MissionList missions={open} />
            ) : (
              <p className="muted" role="status">
                {category === 'all'
                  ? done.length > 0
                    ? '目前的任務都完成了，之後再來看看新任務。'
                    : '目前沒有開放的任務，之後再來看看。'
                  : done.length > 0
                    ? `「${label}」的任務都完成了，之後再來看看新任務。`
                    : `「${label}」目前沒有開放的任務，之後再來看看。`}
              </p>
            )}
          </section>
        )}
        {done.length > 0 && (
          <section className="section" aria-labelledby="missions-done-heading">
            <div className={styles.sectionHeading}>
              <h2 id="missions-done-heading">已完成</h2>
              <span>{done.length} 個任務</span>
            </div>
            <MissionList missions={done} />
          </section>
        )}
      </div>
    </div>
  );
}
