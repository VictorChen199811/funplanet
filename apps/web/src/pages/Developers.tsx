import styles from './Developers.module.css';
import { passTheme } from '../components/PlayerPass';

export function DevelopersPage() {
  return (
    <div className={`page ${passTheme}`} data-m1="">
      <h1 className="visually-hidden">開發者</h1>
      <img className={styles.portrait} src="/mochi.jpg" alt="麻糬" width={214} height={250} />
      <p className={styles.name}>麻糬</p>
      <p className={styles.line}>做了這個網站。</p>
      <div className={styles.introduction}>
        <p>
          希望來到 FUNPLANET的每個人，都能更方便地找到賽事、完成報名，隨時查看賽程與積分。
          也希望透過這個網站，讓現場的報到與賽事安排更順暢。
        </p>
        <p>
          網站會隨著大家的使用慢慢調整。如果你遇到奇怪的問題，
          或心裡冒出「如果有這個功能就好了」，歡迎寫信給我。
        </p>
        <p>場上的勝負交給陀螺，網站的問題可以交給麻糬。</p>
      </div>
      <p className={styles.mail}>
        <a href="mailto:lujiang.scout@gmail.com">寫信給麻糬</a>
        <span>lujiang.scout@gmail.com</span>
      </p>
    </div>
  );
}
