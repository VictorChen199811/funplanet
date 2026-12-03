import { useCallback, useRef, useState, type ReactNode } from 'react';
import { FormDialog } from './FormDialog';
import { ErrorNote } from './marks';

/**
 * 會影響別人或讓東西消失的操作前，用對話框再確認一次。
 * confirmLabel 要寫出結果（「移出這位隊員」），不要寫「確定」；送出中改成 pendingLabel。
 */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  pendingLabel,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  pendingLabel: string;
  pending: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <FormDialog open={open} title={title} onClose={() => !pending && onClose()}>
      <div className="stack">
        <div className="section-note">{children}</div>
        {error && <ErrorNote message={error} />}
        <div className="cluster">
          <button type="button" className="btn" disabled={pending} data-autofocus="" onClick={onConfirm}>
            {pending ? pendingLabel : confirmLabel}
          </button>
          <button type="button" className="btn btn-outline" disabled={pending} onClick={onClose}>
            取消
          </button>
        </div>
      </div>
    </FormDialog>
  );
}

type ConfirmRequest = { title: string; body: ReactNode; confirmLabel: string };

/**
 * 取代 window.confirm：`if (!(await confirm({...}))) return;`，並把 dialog 放進元件的 JSX。
 * 對話框和全站一致，按鈕寫出結果，不會出現瀏覽器原生的「確定／取消」。
 */
export function useConfirm() {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const confirm = useCallback(
    (next: ConfirmRequest) =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setRequest(next);
      }),
    [],
  );
  const settle = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setRequest(null);
  };
  const dialog = (
    <ConfirmDialog
      open={request !== null}
      title={request?.title ?? ''}
      confirmLabel={request?.confirmLabel ?? ''}
      pendingLabel=""
      pending={false}
      onConfirm={() => settle(true)}
      onClose={() => settle(false)}
    >
      {request?.body}
    </ConfirmDialog>
  );
  return { confirm, dialog };
}
