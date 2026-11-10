import { Mark } from './Logo';
import styles from './Watermark.module.css';

/** 固定在畫面中央的標誌浮水印，不攔截點擊，也不進讀屏 */
export function Watermark() {
  return (
    <div className={styles.watermark} aria-hidden="true">
      <Mark className={styles.mark} />
    </div>
  );
}
