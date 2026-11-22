import { REDEMPTION_STATUS_LABELS, REDEMPTION_STATUSES, type Redemption, type RedemptionStatus, type StaffProduct, type StaffRedemption } from '@funplanet/shared';
import { useCallback, useRef, useState } from 'react';
import { FormDialog } from '../components/FormDialog';
import { ScannerCamera } from '../components/ScannerCamera';
import { ErrorNote, Loading } from '../components/marks';
import { errorMessage, post } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import scan from './Scan.module.css';
import styles from './rewards.module.css';

type Outcome = { kind: 'ok'; result: StaffRedemption } | { kind: 'error'; message: string };

const REPEAT_MS = 4000;

function CancelButton({ redemption, onDone }: { redemption: StaffRedemption; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const cancel = useAction(() => post<StaffRedemption>(`/staff/redemptions/${redemption.id}/cancel`, { reason }));
  if (!open) {
    return (
      <button type="button" className="btn-link" onClick={() => setOpen(true)}>
        {redemption.issued ? '作廢' : '取消並退點'}
      </button>
    );
  }
  return (
    <form
      className={styles.inlineForm}
      onSubmit={async (e) => {
        e.preventDefault();
        if (await cancel.run()) onDone();
      }}
    >
      <input className="input" value={reason} maxLength={200} required placeholder={redemption.issued ? '作廢原因' : '取消原因'} aria-label={redemption.issued ? '作廢原因' : '取消原因'} onChange={(e) => setReason(e.target.value)} />
      <button type="submit" className="btn btn-outline btn-small" disabled={cancel.pending || !reason.trim()}>
        確定取消
      </button>
      <button type="button" className="btn-link" onClick={() => setOpen(false)}>
        不要
      </button>
      {cancel.error && <ErrorNote message={cancel.error} />}
    </form>
  );
}

interface StaffPlayer {
  id: number;
  memberNo: string;
  displayName: string;
  teamName: string | null;
}

const CUSTOM = 'custom';

/** 發送兌換券：不扣點，可選任何實體商品（含下架）或自訂品項 */
function IssueVoucher({ onDone }: { onDone: () => void }) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<StaffPlayer | null>(null);
  const [item, setItem] = useState<string>(CUSTOM);
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [note, setNote] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const players = useResource<StaffPlayer[]>(query ? `/staff/players?q=${encodeURIComponent(query)}` : null);
  const products = useResource<StaffProduct[]>(picked ? '/staff/products' : null);
  const physical = (products.data ?? []).filter((p) => !p.avatarFrameId && !p.customTitleId && !p.rankingBarId);
  const chosen = physical.find((p) => String(p.id) === item) ?? null;
  const count = Number(quantity);
  const issue = useAction(() =>
    post<Redemption[]>('/staff/redemptions/issue', {
      userId: picked!.id,
      ...(chosen ? { productId: chosen.id } : { name: name.trim() }),
      quantity: count,
      note,
    }),
  );
  const valid = Number.isInteger(count) && count >= 1 && count <= 20 && note.trim() !== '' && (chosen !== null || name.trim() !== '');

  return (
    <section className={styles.panel} aria-labelledby="issue-voucher">
      <h2 id="issue-voucher" className="section-title">
        發送兌換券
      </h2>
      <p>直接發給選手，不扣點數。可以選商城的實體商品（下架的也可以），或自己填品項。選手會收到通知，在「我的兌換券」出示領取碼領取。</p>
      <form
        className={styles.inlineForm}
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim());
        }}
      >
        <input className="input" value={q} placeholder="名稱、選手編號或 Email" aria-label="找選手" onChange={(e) => setQ(e.target.value)} />
        <button type="submit" className="btn btn-outline">
          搜尋
        </button>
      </form>
      {players.data && players.data.length === 0 && <p className="muted">找不到符合的選手。</p>}
      {players.data && players.data.length > 0 && (
        <ul className={styles.pickList}>
          {players.data.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="btn-link"
                aria-haspopup="dialog"
                onClick={() => {
                  setPicked(p);
                  setItem(CUSTOM);
                  setName('');
                  setQuantity('1');
                  setNote('');
                  setDone(null);
                }}
              >
                {p.displayName}
              </button>
              <span className="muted num"> {p.memberNo}</span>
            </li>
          ))}
        </ul>
      )}
      {done && (
        <p className="notice" role="status">
          {done}
        </p>
      )}
      <FormDialog open={picked !== null} title={picked ? `發送兌換券給 ${picked.displayName}` : '發送兌換券'} onClose={() => setPicked(null)}>
        {picked && (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await issue.run();
              if (r) {
                setDone(`已發送「${r[0]!.productName}」兌換券 ${r.length} 張給 ${picked.displayName}。`);
                setPicked(null);
                onDone();
              }
            }}
          >
            <p className="muted">
              <span className="num">{picked.memberNo}</span>
              {picked.teamName ? `　${picked.teamName}` : ''}
            </p>
            <label className="field">
              <span className="field-label">品項</span>
              <select className="select" value={item} onChange={(e) => setItem(e.target.value)}>
                <option value={CUSTOM}>自訂品項</option>
                {physical.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                    {p.active ? '' : '（未上架）'}
                    {p.stock !== null ? `　剩 ${p.stock}` : ''}
                  </option>
                ))}
              </select>
            </label>
            {!chosen && (
              <label className="field">
                <span className="field-label">品項名稱</span>
                <input className="input" value={name} maxLength={60} required placeholder="例如 飲料一杯" data-autofocus="" onChange={(e) => setName(e.target.value)} />
              </label>
            )}
            <div className="cluster">
              <label className="field">
                <span className="field-label">張數</span>
                <input className="input num" inputMode="numeric" value={quantity} required onChange={(e) => setQuantity(e.target.value)} />
              </label>
              <label className="field" style={{ flex: '1 1 16rem' }}>
                <span className="field-label">發送原因</span>
                <input className="input" value={note} maxLength={200} required placeholder="例如 冠軍獎品" onChange={(e) => setNote(e.target.value)} />
              </label>
            </div>
            <p className="field-hint">每張兌換券各有一個領取碼，一次最多 20 張。{chosen && chosen.stock !== null ? '會扣商品庫存。' : ''}選手會看到發送原因。</p>
            <button type="submit" className="btn" disabled={issue.pending || !valid}>
              {issue.pending ? '發送中…' : '發送'}
            </button>
            {issue.error && <ErrorNote message={issue.error} />}
          </form>
        )}
      </FormDialog>
    </section>
  );
}

export function Redemptions() {
  const [status, setStatus] = useState<RedemptionStatus>('pending');
  const list = useResource<StaffRedemption[]>(`/staff/redemptions?status=${status}`, { pollMs: status === 'pending' ? 15000 : undefined });
  const [manual, setManual] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const last = useRef<{ code: string; at: number } | null>(null);
  const handOver = useAction((id: number) => post<StaffRedemption>(`/staff/redemptions/${id}/fulfill`));

  const submit = useCallback(
    async (raw: string) => {
      const code = raw.trim();
      if (!code || busy) return;
      if (last.current && last.current.code === code && Date.now() - last.current.at < REPEAT_MS) return;
      last.current = { code, at: Date.now() };
      setBusy(true);
      try {
        const result = await post<StaffRedemption>('/staff/redemptions/fulfill', { code });
        setOutcome({ kind: 'ok', result });
        navigator.vibrate?.(60);
        void list.reload();
      } catch (err) {
        setOutcome({ kind: 'error', message: errorMessage(err) });
        navigator.vibrate?.([40, 60, 40]);
      } finally {
        setBusy(false);
      }
    },
    [busy, list],
  );

  return (
    <>
      <p className="page-lede">選手兌換時已經扣點。掃描選手在「我的兌換券」出示的領取碼，確認後交付商品。</p>

      <div className={scan.result} aria-live="assertive">
        {outcome?.kind === 'ok' && (
          <div className={scan.ok}>
            <span className={scan.resultName}>{outcome.result.productName}</span>
            <span>
              {outcome.result.userName}　<span className="num">{outcome.result.memberNo}</span>
            </span>
            <span>已標記為交付，請把商品交給選手。</span>
          </div>
        )}
        {outcome?.kind === 'error' && (
          <div className={scan.fail}>
            <span className={scan.resultName}>無法交付</span>
            <span>{outcome.message}</span>
          </div>
        )}
        {!outcome && <p className="muted">請選手打開「我的兌換券」，出示待領取的領取碼。</p>}
      </div>

      <ScannerCamera onCode={submit} />

      <form
        className={scan.manual}
        onSubmit={(ev) => {
          ev.preventDefault();
          last.current = null;
          void submit(manual).then(() => setManual(''));
        }}
      >
        <label className="field">
          <span className="field-label">手動輸入領取碼</span>
          <input className="input" value={manual} autoComplete="off" onChange={(ev) => setManual(ev.target.value)} />
        </label>
        <button type="submit" className="btn btn-outline" disabled={busy || !manual.trim()}>
          交付
        </button>
      </form>

      <IssueVoucher onDone={() => void list.reload()} />

      <section className="section">
        <div className="tabs" role="tablist" aria-label="兌換單狀態">
          {REDEMPTION_STATUSES.map((s) => (
            <button key={s} type="button" role="tab" className="tab" aria-selected={status === s} onClick={() => setStatus(s)}>
              {REDEMPTION_STATUS_LABELS[s]}
            </button>
          ))}
        </div>
        {list.loading && !list.data && <Loading label="正在載入兌換單" />}
        {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}
        {handOver.error && <ErrorNote message={handOver.error} />}
        {list.data && list.data.length === 0 && <p className="muted">沒有{REDEMPTION_STATUS_LABELS[status]}的兌換單。</p>}
        {list.data && list.data.length > 0 && (
          <div className="table-scroll table-stack">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">單號</th>
                  <th scope="col">兌換時間</th>
                  <th scope="col">選手</th>
                  <th scope="col">商品</th>
                  <th scope="col">點數</th>
                  <th scope="col">{status === 'pending' ? '操作' : '處理'}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((r) => (
                  <tr key={r.id}>
                    <td data-label="單號" className="num">
                      #{r.id}
                    </td>
                    <td data-label="兌換時間" className="num">
                      {formatDateTime(r.createdAt)}
                    </td>
                    <td data-label="選手">
                      {r.userName} <span className="muted num">{r.memberNo}</span>
                    </td>
                    <td data-label="商品">{r.productName}</td>
                    <td data-label="點數" className={r.issued ? undefined : 'num'}>
                      {r.issued ? (
                        <span>
                          發送<span className="muted">　{r.issuedByName}{r.issueNote ? `：${r.issueNote}` : ''}</span>
                        </span>
                      ) : (
                        r.cost
                      )}
                    </td>
                    <td data-label={status === 'pending' ? '操作' : '處理'}>
                      {r.status === 'pending' ? (
                        <div className={styles.rowActions}>
                          <button
                            type="button"
                            className="btn btn-small"
                            disabled={handOver.pending}
                            onClick={async () => {
                              const done = await handOver.run(r.id);
                              if (done) {
                                setOutcome({ kind: 'ok', result: done });
                                void list.reload();
                              }
                            }}
                          >
                            交付
                          </button>
                          <CancelButton redemption={r} onDone={() => void list.reload()} />
                        </div>
                      ) : r.status === 'fulfilled' ? (
                        <span>
                          {r.fulfilledByName}　<span className="muted num">{formatDateTime(r.fulfilledAt!)}</span>
                        </span>
                      ) : (
                        <span>
                          {r.cancelledByName ?? '選手自行取消'}　<span className="muted">{r.cancelReason}</span>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
