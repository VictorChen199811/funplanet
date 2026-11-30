import type { StaffRole } from '@funplanet/shared';
import { Navigate, NavLink, Outlet } from 'react-router';
import { useStaff } from './staff';

const TABS: { to: string; label: string; role: StaffRole }[] = [
  { to: 'products', label: '商品', role: 'staff' },
  { to: 'categories', label: '分類', role: 'staff' },
  { to: 'redemptions', label: '兌換', role: 'staff' },
  { to: 'vouchers', label: '兌換券', role: 'staff' },
  { to: 'ledger', label: '點數', role: 'staff' },
  { to: 'grants', label: '普發點數', role: 'admin' },
];

export function ShopIndex() {
  const { can } = useStaff();
  if (!can('staff')) return <Navigate to="/admin" replace />;
  return <Navigate to={can('admin') ? 'products' : 'redemptions'} replace />;
}

export function Shop() {
  const { can } = useStaff();
  const tabs = TABS.filter((tab) => can(tab.role));
  return (
    <div className="page-wide">
      <h1 className="page-title">商城</h1>
      {tabs.length > 1 && (
        <nav className="tabs" aria-label="商城">
          {tabs.map((tab) => (
            <NavLink key={tab.to} to={tab.to} className="tab" end>
              {tab.label}
            </NavLink>
          ))}
        </nav>
      )}
      <Outlet />
    </div>
  );
}
