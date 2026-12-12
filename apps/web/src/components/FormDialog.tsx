import { useEffect, useId, useRef, type ReactNode } from 'react';
import styles from './FormDialog.module.css';

export function FormDialog({
  open,
  title,
  onClose,
  children,
  wide = false,
  hideTitle = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /** 只放圖片之類不需要標題的內容：標題只留給螢幕報讀器，畫面上只剩關閉按鈕 */
  hideTitle?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={wide ? `${styles.sheet} ${styles.wide}` : styles.sheet}
      aria-labelledby={titleId}
      onClose={(event) => {
        // 視窗裡再開的視窗關閉時，close 事件會傳到外層，只處理自己的
        if (event.target === event.currentTarget) onCloseRef.current();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current();
      }}
    >
      <div className={hideTitle ? `${styles.head} ${styles.headBare}` : styles.head}>
        <h2 id={titleId} className={hideTitle ? 'visually-hidden' : styles.title}>
          {title}
        </h2>
        <button type="button" className="btn btn-outline btn-small" onClick={() => onCloseRef.current()}>
          關閉
        </button>
      </div>
      <div className={styles.body}>{children}</div>
    </dialog>
  );
}
