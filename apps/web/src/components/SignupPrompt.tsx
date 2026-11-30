import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useApp } from '../lib/app';
import styles from './SignupPrompt.module.css';

function dismissKey(memberNo: string) {
  return `funplanet.signup-prompt.dismissed.${memberNo}`;
}

const GRANTED_KEY = 'funplanet.signup-prompt.granted';

/** 填完資料、拿到註冊點數時呼叫：之後不論停在「我的」或跳回原本的頁面，頁面上方都會恭喜一次 */
export function rememberSignupGranted(points: number) {
  try {
    sessionStorage.setItem(GRANTED_KEY, String(points));
  } catch {
    /* 寫不進去時就只靠推播與通知 */
  }
}

function grantedPoints(): number {
  try {
    return Number(sessionStorage.getItem(GRANTED_KEY)) || 0;
  } catch {
    return 0;
  }
}

function forgetGranted() {
  try {
    sessionStorage.removeItem(GRANTED_KEY);
  } catch {
    /* 沒關係 */
  }
}

function dismissed(memberNo: string) {
  try {
    return sessionStorage.getItem(dismissKey(memberNo)) === '1';
  } catch {
    return false;
  }
}

/**
 * 登入了但還沒填選手資料、而且有註冊任務可以領時，每頁最上面提醒「填完送 N 點」。
 * 只幫小孩報名的家長可以關掉，這次瀏覽不再出現，下次開網站會再提醒一次。
 */
export function SignupPrompt() {
  const { member } = useApp();
  const { pathname, search } = useLocation();
  const [closed, setClosed] = useState(false);
  const granted = member?.profileComplete ? grantedPoints() : 0;
  if (granted > 0) {
    return (
      <div className={styles.prompt} role="status">
        <p className={styles.copy}>
          選手資料完成！已送你 <strong className="num">{granted.toLocaleString('zh-TW')}</strong> 點。
        </p>
        <div className={styles.actions}>
          <Link className="btn btn-small" to="/shop" onClick={forgetGranted}>
            去點數商城
          </Link>
          <button
            type="button"
            className={`btn-link ${styles.close}`}
            onClick={() => {
              forgetGranted();
              setClosed((c) => !c);
            }}
          >
            知道了
          </button>
        </div>
      </div>
    );
  }
  if (!member || member.viewAs || member.profileComplete || member.signupReward <= 0) return null;
  if (pathname === '/account' || closed || dismissed(member.memberNo)) return null;
  const next = encodeURIComponent(`${pathname}${search}`);
  return (
    <div className={styles.prompt} role="status">
      <p className={styles.copy}>
        填完選手資料就送 <strong className="num">{member.signupReward.toLocaleString('zh-TW')}</strong> 點，可以到點數商城兌換商品。
      </p>
      <div className={styles.actions}>
        <Link className="btn btn-small" to={`/account?next=${next}`}>
          去填寫
        </Link>
        <button
          type="button"
          className={`btn-link ${styles.close}`}
          onClick={() => {
            try {
              sessionStorage.setItem(dismissKey(member.memberNo), '1');
            } catch {
              /* 寫不進去時，這次關掉即可 */
            }
            setClosed(true);
          }}
        >
          稍後再說
        </button>
      </div>
    </div>
  );
}
