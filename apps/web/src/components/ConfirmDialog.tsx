import type { ReactNode } from 'react';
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
