import { useId, useState, type ReactNode } from 'react';
import styles from './Explain.module.css';

/** 標題旁的「！」按鈕：說明文字平常收起來，點了才在標題下方展開。title 給螢幕報讀器用 */
export function Explain({ title, heading, children }: { title: string; heading: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={styles.explain}>
      <div className={styles.head}>
        {heading}
        <button type="button" className={styles.toggle} aria-label={`${title}說明`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="10" />
            <path d="M12 7v6M12 16.5v.01" />
          </svg>
        </button>
      </div>
      <p id={id} className={`muted ${styles.text}`} hidden={!open}>
        {children}
      </p>
    </div>
  );
}
