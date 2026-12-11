// 底部導覽的寬體英文小標和選手證共用同一套字
import '@fontsource-variable/archivo/wdth.css';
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

/** 底部導覽和桌機側欄共用；sideLabel 是側欄空間夠時的完整名稱。任務收在點數商城裡 */
/** en：底部導覽上方的寬體英文小標；tone：底部導覽這一項的代表色 */
const NAV: { to: string; label: string; en: string; tone: string; sideLabel?: string; end: boolean; also?: string[] }[] = [
  { to: '/', label: '賽事', en: 'Event', tone: 'ion', end: true, also: ['/events'] },
  { to: '/titles', label: '稱號', en: 'Title', tone: 'stellar', end: false },
  { to: '/challenges', label: '挑戰', en: 'Boss', tone: 'ember', sideLabel: '館主挑戰', end: false },
  { to: '/rankings', label: '排名', en: 'Rank', tone: 'aurora', end: false, also: ['/teams'] },
  { to: '/account', label: '我的', en: 'Me', tone: 'nebula', end: false, also: ['/vouchers'] },
];

const FOOTER: { to: string; label: string; sideLabel?: string; end: boolean; also?: string[] }[] = [
  ...NAV,
  { to: '/developers', label: '開發者', end: false },
];

const LEGAL = [
  { to: '/privacy', label: '隱私權' },
  { to: '/terms', label: '使用條款' },
];

/** 點數商城入口：手機是懸浮在右下角的按鈕，登入後只顯示星號與持有點數（名稱留給報讀軟體）；桌機是側欄最上面的亮色項目，名稱與點數都顯示 */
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
      {/* 有點數可顯示時收成「星號＋點數」的小膠囊，少蓋住內容；名稱留給報讀軟體 */}
      <span className={points !== null ? 'visually-hidden' : styles.shopLabel}>點數商城</span>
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

  const navItems = (variant: 'side' | 'bottom') =>
    NAV.map((item) => (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.end}
        data-tone={variant === 'bottom' ? item.tone : undefined}
        className={({ isActive }) => (isActive || item.also?.some((p) => pathname.startsWith(p)) ? styles.active : styles.link)}
      >
        {variant === 'side' ? (
          (item.sideLabel ?? item.label)
        ) : (
          <>
            <span className={styles.navEn} aria-hidden="true">
              {item.en}
            </span>
            {item.label}
          </>
        )}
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
            {navItems('side')}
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
          {navItems('bottom')}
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
              {item.sideLabel ?? item.label}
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
