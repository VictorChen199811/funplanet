import { Link } from 'react-router';
import { PassHero, passLead, passTheme } from '../components/PlayerPass';

export function NotFoundPage() {
  return (
    <div className={`page ${passTheme}`} data-m1="">
      <PassHero eyebrow="FUNPLANET · 迷航" word="Error" punch="404." title="找不到這個頁面" />
      <p className={passLead}>網址可能打錯了，或這場賽事已經下架。</p>
      <Link className="btn" to="/">
        查看賽事
      </Link>
    </div>
  );
}
