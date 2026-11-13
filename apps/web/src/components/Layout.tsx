import { useLayoutEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { useApp } from '../lib/app';
import { EntranceNotice } from './EntranceNotice';
import { Mark } from './Logo';
import styles from './Layout.module.css';

const NAV = [
  { to: '/', label: '賽事', end: true, also: ['/events'] },
  { to: '/activities', label: '活動', end: false },
  { to: '/rankings', label: '排名', end: false, also: ['/teams'] },
  { to: '/titles', label: '稱號', end: false },
  { to: '/account', label: '我的', end: false },
];

const FOOTER = [
  { to: '/', label: '賽事', end: true, also: ['/events'] },
  { to: '/activities', label: '活動', end: false },
  { to: '/rankings', label: '排名', end: false, also: ['/teams'] },
  { to: '/titles', label: '稱號', end: false },
  { to: '/account', label: '我的', end: false },
  { to: '/developers', label: '開發者', end: false },
];

const LEGAL = [
  { to: '/privacy', label: '隱私權' },
  { to: '/terms', label: '使用條款' },
];

function ShopLink({ className }: { className: string | undefined }) {
  const { member } = useApp();
  return (
    <NavLink to="/shop" className={({ isActive }) => `${className} ${isActive ? styles.shopHere : ''}`}>
      <span className={styles.shopLabel}>積分商城</span>
      {member && (
        <span className={styles.shopPoints}>
          <span className="num">{member.pointBalance.toLocaleString('zh-TW')}</span> 點
        </span>
      )}
    </NavLink>
  );
}

export function Layout() {
  const { member } = useApp();
  const { pathname } = useLocation();

  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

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
      <div className={styles.body}>
        <header className={styles.side}>
          <Link to="/" className={styles.brand} aria-label="FUNPLANET 首頁">
            <Mark className={styles.mark} />
            <span className={styles.brandText}>
              <span className={styles.brandName}>FUNPLANET</span>
              <span className={styles.brandSub}>好好玩聚屋 戰鬥陀螺</span>
            </span>
          </Link>
          <ShopLink className={styles.shopTop} />
          <nav className={styles.nav} aria-label="主要導覽">
            {items}
          </nav>
          <p className={styles.who}>{member ? <>已登入：{member.displayName}</> : <Link to="/account">登入或加入</Link>}</p>
        </header>
        <main id="main" className={styles.main}>
          <div key={pathname} className={styles.enter}>
            <div className={styles.mainBar}>
              <ShopLink className={styles.shopMain} />
            </div>
            <Outlet />
          </div>
        </main>
        <nav className={styles.bottom} aria-label="主要導覽">
          {items}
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
