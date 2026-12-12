import { useEffect, useId, useRef, type ReactNode } from 'react';
import styles from './FormDialog.module.css';

export function FormDialog({
  open,
  title,
  onClose,
  children,
  wide = false,
  bare = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /** 只放一張圖：標題只留給螢幕報讀器，圖片貼齊視窗邊緣，關閉按鈕浮在圖上 */
  bare?: boolean;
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
      className={[styles.sheet, wide && styles.wide, bare && styles.bare].filter(Boolean).join(' ')}
      aria-labelledby={titleId}
      onClose={(event) => {
        // 視窗裡再開的視窗關閉時，close 事件會傳到外層，只處理自己的
        if (event.target === event.currentTarget) onCloseRef.current();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current();
      }}
    >
      <div className={styles.head}>
        <h2 id={titleId} className={bare ? 'visually-hidden' : styles.title}>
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
