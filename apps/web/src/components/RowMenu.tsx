import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import styles from './RowMenu.module.css';

export type RowMenuItem = {
  label: string;
  onSelect: () => void;
  /** 停用、刪除這類會讓東西消失的操作：放在分隔線之後並標紅 */
  danger?: boolean;
  disabled?: boolean;
  /** 滑過時的補充說明，也會讀給螢幕閱讀器 */
  hint?: string;
};

/**
 * 表格列、卡片上的「更多」選單：把次要和破壞性操作收起來，列上只留最常用的一顆按鈕。
 * 選單用 fixed 定位，放在 .table-scroll 裡也不會被裁掉；捲動、點外面或按 Esc 會關閉。
 */
export function RowMenu({ label, items, text = '更多' }: { label: string; items: (RowMenuItem | false | null | undefined | '')[]; text?: string }) {
  const list = items.filter((item): item is RowMenuItem => Boolean(item));
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const close = (focusTrigger: boolean) => {
    setOpen(false);
    if (focusTrigger) trigger.current?.focus();
  };

  // 開啟時對齊按鈕右下；下方放不下就往上開
  useLayoutEffect(() => {
    if (!open || !trigger.current || !menu.current) return;
    const t = trigger.current.getBoundingClientRect();
    const m = menu.current.getBoundingClientRect();
    const gap = 4;
    const below = t.bottom + gap + m.height <= window.innerHeight;
    const top = below ? t.bottom + gap : Math.max(gap, t.top - gap - m.height);
    const left = Math.min(Math.max(gap, t.right - m.width), window.innerWidth - m.width - gap);
    setPos({ top, left });
    menu.current.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) close(false);
    };
    const onMove = (e: Event) => {
      if (menu.current?.contains(e.target as Node)) return;
      close(false);
    };
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open]);

  if (list.length === 0) return null;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  const safe = list.filter((item) => !item.danger);
  const danger = list.filter((item) => item.danger);
  const renderItem = (item: RowMenuItem) => (
    <button
      key={item.label}
      type="button"
      role="menuitem"
      className={item.danger ? `${styles.item} ${styles.danger}` : styles.item}
      disabled={item.disabled}
      title={item.hint}
      onClick={() => {
        close(true);
        item.onSelect();
      }}
    >
      {item.label}
    </button>
  );

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="btn btn-outline btn-small"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {text}
        <span aria-hidden="true" className={styles.caret} />
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={label}
          className={styles.menu}
          style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden', top: 0, left: 0 }}
          onKeyDown={onKeyDown}
        >
          {safe.map(renderItem)}
          {safe.length > 0 && danger.length > 0 && <hr className={styles.sep} />}
          {danger.map(renderItem)}
        </div>
      )}
    </>
  );
}
