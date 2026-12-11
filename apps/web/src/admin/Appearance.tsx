import { NavLink, Outlet } from 'react-router';

const TABS = [
  { to: 'frames', label: '頭像框' },
  { to: 'titles', label: '稱號' },
  { to: 'bars', label: '背景版' },
  { to: 'season-bars', label: '賽季背景版' },
] as const;

export function Appearance() {
  return (
    <div className="page">
      <h1 className="page-title">裝飾</h1>
      <nav className="tabs" aria-label="裝飾">
        {TABS.map((tab) => (
          <NavLink key={tab.to} to={tab.to} className="tab" end>
            {tab.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
