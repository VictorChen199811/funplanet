import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../lib/app';
import { imageFallback, thumbnailUrl } from '../lib/thumbnail';
import styles from './EntranceNotice.module.css';

const SEEN_KEY = 'funplanet.entrance-notice';

function taipeiToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
}

function hiddenToday(version: string) {
  try {
    const saved = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '') as { updatedAt?: string; day?: string };
    return saved.updatedAt === version && saved.day === taipeiToday();
  } catch {
    return false;
  }
}

/** 「知道了」只關掉這次瀏覽：同一個分頁重新整理不再跳，下次開啟才會再看到 */
function dismissedThisVisit(version: string) {
  try {
    return sessionStorage.getItem(SEEN_KEY) === version;
  } catch {
    return false;
  }
}

function rememberThisVisit(version: string) {
  try {
    sessionStorage.setItem(SEEN_KEY, version);
  } catch {
    /* 寫不進時，這次關掉即可 */
  }
}

function rememberToday(version: string) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify({ updatedAt: version, day: taipeiToday() }));
  } catch {
    /* 隱私模式寫不進時，這次關掉即可 */
  }
}

export function EntranceNotice() {
  const { config, member } = useApp();
  const notice = config.notice;
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const version = notice?.updatedAt ?? '';
  const [open, setOpen] = useState(() => Boolean(notice && !hiddenToday(notice.updatedAt) && !dismissedThisVisit(notice.updatedAt)));
  const closeRef = useRef<(forToday?: boolean) => void>(() => {});
  closeRef.current = (forToday = false) => {
    if (version) (forToday ? rememberToday : rememberThisVisit)(version);
    setOpen(false);
  };

  useEffect(() => {
    if (!notice) return;
    setOpen(!hiddenToday(notice.updatedAt) && !dismissedThisVisit(notice.updatedAt));
  }, [notice]);

  useEffect(() => {
    if (!open) return;
    const node = dialogRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    node?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = [...node.querySelectorAll<HTMLElement>('button, a[href]')].filter((item) => !item.hasAttribute('disabled'));
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, [open]);

  if (!notice || !open) return null;

  const close = () => closeRef.current(false);
  const hideToday = () => closeRef.current(true);
  const label = notice.title.trim() || '公告';

  return createPortal(
    <div className={styles.backdrop} data-cosmos="" onMouseDown={close}>
      <div
        ref={dialogRef}
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={notice.title.trim() ? titleId : undefined}
        aria-label={notice.title.trim() ? undefined : label}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {notice.imageUrl && (
          <img className={styles.image} src={thumbnailUrl(notice.imageUrl)} onError={imageFallback(thumbnailUrl(notice.imageUrl), notice.imageUrl)} alt={notice.title.trim() ? '' : '公告'} />
        )}
        <div className={styles.copy}>
          {notice.title.trim() && (
            <h2 id={titleId} className={styles.title}>
              {notice.title}
            </h2>
          )}
          {notice.body.trim() && <p className={styles.body}>{notice.body}</p>}
          <div className={styles.actions}>
            <button type="button" className="btn" onClick={close}>
              知道了
            </button>
            {member && (
              <button type="button" className="btn btn-outline" onClick={hideToday}>
                今日不再顯示
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
