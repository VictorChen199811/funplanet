import type { ShopOverview } from '@funplanet/shared';
import { Link } from 'react-router';
import { MissionList } from '../components/MissionList';
import { ErrorNote, Loading } from '../components/marks';
import { useApp } from '../lib/app';
import { useResource } from '../lib/hooks';
import styles from './Missions.module.css';

export function MissionsPage() {
  const { member, memberLoading } = useApp();
  const missions = useResource<ShopOverview>(memberLoading ? null : `/members/shop${member ? `?u=${member.id}` : ''}`);
  const balance = missions.data?.signedIn ? missions.data.balance : member?.pointBalance;

  return (
    <div className="page">
      <h1 className="page-title">任務</h1>
      <p className="page-lede">參加比賽、完成任務就能累積點數，到積分商城兌換實體商品或個人裝飾。</p>
      <section className={styles.wallet} aria-label="我的點數">
        <div className={styles.balance}>
          <h2 className={styles.balanceLabel}>目前持有點數</h2>
          {memberLoading ? <p role="status">正在載入點數…</p> : member ? (
            <p className={styles.balanceAmount}><strong className="num">{balance?.toLocaleString('zh-TW')}</strong><span>點</span></p>
          ) : <p className={styles.signedOut}>登入後查看你的點數</p>}
          <p className={styles.hint}>完成任務累積，可在積分商城兌換商品。</p>
        </div>
        <div className={styles.actions}>
          <Link to={member ? '/shop/claim' : '/account?next=/missions'} className="btn">
            {member ? '掃描 QR code 領點數' : '登入後領取任務點數'}
          </Link>
          <Link to="/shop" className="btn btn-outline">前往積分商城</Link>
        </div>
      </section>
      {missions.loading && !missions.data && <Loading label="正在載入任務" />}
      {missions.error && <ErrorNote message={missions.error} onRetry={missions.reload} />}
      {missions.data && (
        <section className="section" aria-labelledby="missions-heading">
          <div className={styles.sectionHeading}>
            <h2 id="missions-heading">目前任務</h2>
            <span>{missions.data.missions.length} 個任務</span>
          </div>
          {missions.data.missions.length > 0 ? (
            <MissionList missions={missions.data.missions} />
          ) : (
            <p className="muted">目前沒有開放的任務，之後再來看看。</p>
          )}
        </section>
      )}
    </div>
  );
}
