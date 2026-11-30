import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { useApp } from '../lib/app';
import { useScrollMemory } from '../lib/scrollMemory';
import { EntranceNotice } from './EntranceNotice';
import { ActingBanner } from './Household';
import { NotificationBell } from './NotificationBell';
import { ViewAsBanner } from './ViewAsBanner';
import { Mark } from './Logo';
import styles from './Layout.module.css';
import { SignupPrompt } from './SignupPrompt';

const NAV = [
  { to: '/', label: '賽事', end: true, also: ['/events'] },
  { to: '/titles', label: '稱號', end: false },
  { to: '/rankings', label: '排名', end: false, also: ['/teams'] },
  { to: '/missions', label: '任務', end: false, also: ['/shop/claim'] },
  { to: '/account', label: '我的', end: false, also: ['/vouchers'] },
];

const FOOTER = [
  ...NAV,
  { to: '/developers', label: '開發者', end: false },
];

const LEGAL = [
  { to: '/privacy', label: '隱私權' },
  { to: '/terms', label: '使用條款' },
];

/** 點數商城入口：手機是懸浮在右下角的按鈕，桌機是側欄最上面的亮色項目 */
function ShopTab({ variant }: { variant: 'float' | 'side' }) {
  const { member } = useApp();
  const { pathname } = useLocation();
  const points = member ? member.pointBalance.toLocaleString('zh-TW') : null;
  if (variant === 'side') {
    return (
      <NavLink to="/shop" end className={({ isActive }) => `${styles.shopSide} ${isActive ? styles.shopHere : ''}`}>
        <span className={styles.shopLabel}>點數商城</span>
        {points !== null && (
          <span className={styles.shopPoints}>
            <span className="num">{points}</span> 點
          </span>
        )}
      </NavLink>
    );
  }
  // 已經在商城頁就不需要懸浮入口
  if (pathname === '/shop') return null;
  return (
    <NavLink to="/shop" end className={styles.shopFab}>
      <span className={styles.shopStar} aria-hidden="true" />
      <span className={styles.shopLabel}>點數商城</span>
      {points !== null && (
        <span className={styles.shopPoints}>
          <span className="num">{points}</span> 點
        </span>
      )}
    </NavLink>
  );
}

export function Layout() {
  const { member, household } = useApp();
  const accountName = household && household.actingUserId !== household.accountId ? household.profiles[0]?.displayName : null;
  const { pathname } = useLocation();

  useScrollMemory();

  const items = NAV.map((item) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.end}
      className={({ isActive }) => (isActive || item.also?.some((p) => pathname.startsWith(p)) ? styles.active : styles.link)}
    >
      {item.label}
    </NavLink>
  ));

  return (
    <div className={styles.shell} data-cosmos="">
      <a className={styles.skip} href="#main">
        跳到主要內容
      </a>
      <ViewAsBanner />
      <div className={styles.body}>
        <header className={styles.side}>
          <Link to="/" className={styles.brand} aria-label="FUNPLANET 首頁">
            <Mark className={styles.mark} />
            <span className={styles.brandText}>
              <span className={styles.brandName}>FUNPLANET</span>
              <span className={styles.brandSub}>好好玩聚屋 戰鬥陀螺</span>
            </span>
          </Link>
          <nav className={styles.nav} aria-label="主要導覽">
            <ShopTab variant="side" />
            {items}
          </nav>
          <p className={styles.who}>{member ? <Link to="/account">{accountName ? `${accountName} 正在操作：${member.displayName}` : `已登入：${member.displayName}`}</Link> : <Link to="/account">登入或加入</Link>}</p>
        </header>
        <NotificationBell />
        <main id="main" className={styles.main}>
          <div key={pathname} className={styles.enter}>
            <ActingBanner />
            <SignupPrompt />
            <Outlet />
          </div>
        </main>
        <nav className={styles.bottom} aria-label="主要導覽">
          {items}
          {/* 掛在導覽列上，捲到頁尾導覽列被推上去時才會一起移動，不會蓋住導覽列 */}
          <ShopTab variant="float" />
        </nav>
      </div>
      <footer className={styles.footer}>
        <p className={styles.footerName}>FUNPLANET</p>
        <p className={styles.footerLede}>好好玩聚屋 戰鬥陀螺的賽事頁。報名、賽程與積分都在這裡。</p>
        <nav className={styles.footerNav} aria-label="頁尾">
          {FOOTER.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => (isActive || item.also?.some((p) => pathname.startsWith(p)) ? styles.footerHere : styles.footerLink)}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <nav className={styles.footerLegal} aria-label="條款">
          {LEGAL.map((item) => (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => (isActive ? styles.footerHere : styles.footerLink)}>
              {item.label}
            </NavLink>
          ))}
        </nav>
      </footer>
      <EntranceNotice />
    </div>
  );
}
