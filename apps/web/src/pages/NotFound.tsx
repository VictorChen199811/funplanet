import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <div className="page">
      <h1 className="page-title">找不到這個頁面</h1>
      <p className="page-lede">網址可能打錯了，或這場賽事已經下架。</p>
      <Link className="btn" to="/">
        查看賽事
      </Link>
    </div>
  );
}
