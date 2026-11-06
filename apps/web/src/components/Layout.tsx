import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { useApp } from '../lib/app';
import { Mark } from './Logo';
import styles from './Layout.module.css';

const NAV = [
  { to: '/', label: '賽事', end: true, also: ['/events'] },
  { to: '/activities', label: '活動', end: false },
  { to: '/rankings', label: '排名', end: false, also: ['/teams'] },
  { to: '/account', label: '我的', end: false },
];

export function Layout() {
  const { member } = useApp();
  const { pathname } = useLocation();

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
    <div className={styles.shell}>
      <a className={styles.skip} href="#main">
        跳到主要內容
      </a>
      <header className={styles.side}>
        <Link to="/" className={styles.brand} aria-label="FUNPLANET 首頁">
          <Mark className={styles.mark} />
          <span className={styles.brandText}>
            <span className={styles.brandName}>FUNPLANET</span>
            <span className={styles.brandSub}>Fun星球戰鬥陀螺</span>
          </span>
        </Link>
        <nav className={styles.nav} aria-label="主要導覽">
          {items}
        </nav>
        <p className={styles.who}>{member ? <>已登入：{member.displayName}</> : <Link to="/account">登入或加入</Link>}</p>
      </header>
      <main id="main" className={styles.main}>
        <Outlet />
      </main>
      <nav className={styles.bottom} aria-label="主要導覽">
        {items}
      </nav>
    </div>
  );
}
