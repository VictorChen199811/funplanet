import { useEffect, useState } from 'react';
import { errorMessage, post } from '../lib/api';
import { useApp } from '../lib/app';
import styles from './ViewAsBanner.module.css';

/** 站長以會員角度檢視時固定在最上面，避免誤以為是自己的帳號 */
export function ViewAsBanner() {
  const { member } = useApp();
  const viewAs = member?.viewAs;
  const expiresAt = viewAs?.expiresAt;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!expiresAt) return;
    // 到期就重新載入，畫面不會停留在會員的資料上
    const check = () => {
      if (Date.now() >= Date.parse(expiresAt)) window.location.assign('/admin/members');
    };
    const id = window.setInterval(check, 5000);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', check);
    };
  }, [expiresAt]);

  if (!member || !viewAs) return null;
  const until = new Date(viewAs.expiresAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' });
  return (
    <div className={styles.banner} role="status">
      <span>
        {viewAs.staffName}正在唯讀檢視 <strong>{member.displayName}</strong>（{member.memberNo}），到 {until} 為止。{error}
      </span>
      <button
        type="button"
        className={styles.end}
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setError(null);
          try {
            await post('/staff/view-as/end');
            window.location.assign('/admin/members');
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
