import { useEffect, useState } from 'react';
import { errorMessage, post } from '../lib/api';
import bannerStyles from '../components/ViewAsBanner.module.css';
import styles from './admin.module.css';
import { useStaff } from './staff';

/** 站長以其他工作人員身分檢視後台時固定在最上面，避免誤以為是自己的帳號 */
export function StaffViewBanner() {
  const { me } = useStaff();
  const viewAs = me.viewAs;
  const expiresAt = viewAs?.expiresAt;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!expiresAt) return;
    // 到期就回到帳號頁，畫面不會停留在對方的權限上
    const check = () => {
      if (Date.now() >= Date.parse(expiresAt)) window.location.assign('/admin/accounts');
    };
    const id = window.setInterval(check, 5000);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', check);
    };
  }, [expiresAt]);

  if (!viewAs) return null;
  const until = new Date(viewAs.expiresAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' });
  return (
    // 放在後台頂端列裡面，跟著頂端列固定在畫面上
    <div className={`${bannerStyles.banner} ${styles.viewBanner}`} role="status">
      <span>
        {viewAs.ownerName}正以 <strong>{me.displayName}</strong>（{me.username}）的身分唯讀檢視後台，到 {until} 為止。{error}
      </span>
      <button
        type="button"
        className={bannerStyles.end}
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setError(null);
          try {
            await post('/staff/staff-view/end');
            window.location.assign('/admin/accounts');
          } catch (err) {
            setError(errorMessage(err));
            setPending(false);
          }
        }}
      >
        結束檢視
      </button>
    </div>
  );
}
