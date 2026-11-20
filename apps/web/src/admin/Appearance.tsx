import { NavLink, Outlet } from 'react-router';

const TABS = [
  { to: 'frames', label: '頭像框' },
  { to: 'titles', label: '稱號' },
  { to: 'bars', label: '排名條' },
  { to: 'season-bars', label: '賽季姓名條' },
] as const;

export function Appearance() {
  return (
    <div className="page">
      <h1 className="page-title">外觀</h1>
      <nav className="tabs" aria-label="外觀">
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
