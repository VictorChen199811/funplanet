import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import styles from './Display.module.css';

/**
 * 把內容照原尺寸排開，再等比縮放到剛好放進這個框（電視上沒有人能捲動）。
 * 內容比框小時最多放大到 max 倍，避免少少幾場時字太小。
 * transform 不影響 offsetWidth / offsetHeight，量到的一直是原尺寸。
 */
export function FitBox({ children, max = 1, align = 'center' }: { children: ReactNode; max?: number; align?: 'center' | 'start' }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    const box = outer.current;
    const content = inner.current;
    if (!box || !content) return;
    const fit = () => {
      const w = content.offsetWidth;
      const h = content.offsetHeight;
      if (w === 0 || h === 0) return;
      const next = Math.min(max, box.clientWidth / w, box.clientHeight / h);
      setScale((prev) => (Math.abs(prev - next) < 0.005 ? prev : next));
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    observer.observe(content);
    return () => observer.disconnect();
  }, [max]);

  return (
    <div ref={outer} className={styles.fitBox} data-align={align}>
      <div
        ref={inner}
        className={styles.fitContent}
        style={{ transform: align === 'center' ? `translate(-50%, -50%) scale(${scale})` : `translateX(-50%) scale(${scale})` }}
      >
        {children}
      </div>
    </div>
  );
}
