import { STATE_LABELS, type DisplayScreen, type DisplayScreenWithUrl, type EventSummary } from '@funplanet/shared';
import { lazy, Suspense, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FormDialog } from '../components/FormDialog';
import { ErrorNote, Loading } from '../components/marks';
import { del, patch, post } from '../lib/api';
import { formatDay, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './Displays.module.css';

// 轉播字卡動畫預覽，只有打開這一頁才載入
const MotionPreview = lazy(() => import('../display/MotionPreview'));

interface DisplayList {
  screens: DisplayScreen[];
  events: EventSummary[];
}

function lastSeen(iso: string | null) {
  if (!iso) return '尚未連線';
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 2) return '連線中';
  return `最後連線 ${formatDay(iso)} ${formatTime(iso)}`;
}

/** 新增或重新產生後顯示一次完整網址；之後只存雜湊，看不到原網址 */
function UrlDialog({ screen, onClose }: { screen: DisplayScreenWithUrl | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  if (!screen) return null;
  const copy = async () => {
    await navigator.clipboard?.writeText(screen.url);
    setCopied(true);
  };
  return (
    <FormDialog open title={`「${screen.name}」的投屏網址`} onClose={onClose}>
      <div className="stack">
        <p className="section-note">在電視的瀏覽器打開這個網址，或用手機掃 QR code 後投放到電視。網址只會顯示這一次，請先複製保存；忘記時可以重新產生。</p>
        <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(screen.qrSvg)}`} alt="投屏網址 QR code" width={200} height={200} className={styles.qr} />
        <input className="input" readOnly value={screen.url} aria-label="投屏網址" onFocus={(e) => e.currentTarget.select()} />
        <div className="cluster">
          <button type="button" className="btn" onClick={copy}>
            {copied ? '已複製' : '複製網址'}
          </button>
          <a className="btn btn-outline" href={screen.url} target="_blank" rel="noreferrer">
            開啟投屏
          </a>
          <button type="button" className="btn btn-outline" onClick={onClose}>
            關閉
          </button>
        </div>
      </div>
    </FormDialog>
  );
}

function ScreenRow({ screen, events, onChanged, onUrl }: { screen: DisplayScreen; events: EventSummary[]; onChanged: () => void; onUrl: (s: DisplayScreenWithUrl) => void }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(screen.name);
  const [confirm, setConfirm] = useState<'rotate' | 'delete' | null>(null);
  const update = useAction((body: { name?: string; pinnedEventId?: number | null }) => patch<DisplayScreen>(`/staff/displays/${screen.id}`, body));
  const rotate = useAction(() => post<DisplayScreenWithUrl>(`/staff/displays/${screen.id}/rotate`));
  const remove = useAction(async () => {
    await del<void>(`/staff/displays/${screen.id}`);
    return true;
  });
  // 指定的賽事可能已經不在可選清單（例如超過一週前結束），仍要能看到目前的設定
  const pinnedMissing = screen.pinnedEventId !== null && !events.some((e) => e.id === screen.pinnedEventId);

  const submitName = async (event: FormEvent) => {
    event.preventDefault();
    if (await update.run({ name })) {
      setRenaming(false);
      onChanged();
    }
  };

  return (
    <li className={`${styles.screen} stack`}>
      <div className={styles.head}>
        <div>
          <h3 className="section-title">{screen.name}</h3>
          <p className="muted">{lastSeen(screen.lastSeenAt)}</p>
        </div>
        <div className="cluster">
          <button type="button" className="btn btn-outline btn-small" onClick={() => setRenaming(true)}>
            改名稱
          </button>
          <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirm('rotate')}>
            重新產生網址
          </button>
          <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirm('delete')}>
            刪除
          </button>
        </div>
      </div>
      <label className="field">
        <span className="field-label">顯示的賽事</span>
        <select
          className="select"
          value={screen.pinnedEventId ?? ''}
          disabled={update.pending}
          onChange={async (e) => {
            if (await update.run({ pinnedEventId: e.target.value === '' ? null : Number(e.target.value) })) onChanged();
          }}
        >
          <option value="">自動：有進行中的賽事就固定顯示，否則顯示今天報到中的賽事</option>
          {pinnedMissing && <option value={screen.pinnedEventId!}>{screen.pinnedEventName ?? `賽事 #${screen.pinnedEventId}`}</option>}
          {events.map((e) => (
            <option key={e.id} value={e.id}>
              {formatDay(e.startsAt)} {formatTime(e.startsAt)}　{e.name}（{STATE_LABELS[e.state]}）
            </option>
          ))}
        </select>
        <span className="field-hint">
          只列出還沒結束的賽事。自動模式有多場進行中時在這幾場之間輪流；沒有進行中也沒有報到中的賽事時，顯示今天最後結束的那場，都沒有時顯示下一場賽事。
        </span>
      </label>
      {update.error && <ErrorNote message={update.error} />}

      <FormDialog open={renaming} title="改螢幕名稱" onClose={() => setRenaming(false)}>
        <form className="stack" onSubmit={submitName}>
          <label className="field">
            <span className="field-label">名稱</span>
            <input className="input" value={name} maxLength={40} required onChange={(e) => setName(e.target.value)} />
          </label>
          {update.error && <ErrorNote message={update.error} />}
          <div className="cluster">
            <button type="submit" className="btn" disabled={update.pending}>
              {update.pending ? '儲存中…' : '儲存名稱'}
            </button>
            <button type="button" className="btn btn-outline" onClick={() => setRenaming(false)}>
              取消
            </button>
          </div>
        </form>
      </FormDialog>

      <ConfirmDialog
        open={confirm === 'rotate'}
        title="重新產生投屏網址"
        confirmLabel="產生新網址"
        pendingLabel="產生中…"
        pending={rotate.pending}
        error={rotate.error}
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          const next = await rotate.run();
          if (next) {
            setConfirm(null);
            onUrl(next);
            onChanged();
          }
        }}
      >
        舊網址會立刻失效，開著舊網址的電視會顯示「網址已失效」，需要改開新網址。
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'delete'}
        title="刪除投屏螢幕"
        confirmLabel="刪除這個螢幕"
        pendingLabel="刪除中…"
        pending={remove.pending}
        error={remove.error}
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          if (await remove.run()) {
            setConfirm(null);
            onChanged();
          }
        }}
      >
        「{screen.name}」的網址會立刻失效。
      </ConfirmDialog>
    </li>
  );
}

/** 後台：管理店裡的投屏電視 */
export function Displays() {
  const list = useResource<DisplayList>('/staff/displays');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [shown, setShown] = useState<DisplayScreenWithUrl | null>(null);
  const create = useAction((value: string) => post<DisplayScreenWithUrl>('/staff/displays', { name: value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const screen = await create.run(name);
    if (screen) {
      setAdding(false);
      setName('');
      setShown(screen);
      await list.reload();
    }
  };

  return (
    <div className="page-wide stack">
      <header className="stack">
        <h1 className="page-title">店內投屏</h1>
        <p className="page-lede">在店裡的電視顯示報到進度、目前對戰、賽程與名次，賽事一有變動畫面就會自動更新。比賽結束時，若本季排行榜前 10 名有變動會播放名次變化動畫。</p>
      </header>
      <div className="cluster">
        <button type="button" className="btn" onClick={() => setAdding(true)}>
          新增螢幕
        </button>
      </div>
      {list.loading && !list.data && <Loading label="正在載入投屏螢幕" />}
      {list.error && !list.data && <ErrorNote message={list.error} onRetry={list.reload} />}
      {list.data && list.data.screens.length === 0 && (
        <div className="notice">還沒有投屏螢幕。新增一個螢幕會產生專屬網址，在電視的瀏覽器打開就能顯示賽事，不需要登入。</div>
      )}
      {list.data && list.data.screens.length > 0 && (
        <ul className="stack">
          {list.data.screens.map((s) => (
            <ScreenRow key={s.id} screen={s} events={list.data!.events} onChanged={() => void list.reload()} onUrl={setShown} />
          ))}
        </ul>
      )}

      <section className="section" aria-labelledby="motion-preview">
        <h2 id="motion-preview" className="section-title">
          轉播字卡動畫預覽
        </h2>
        <p className="section-note">預覽得分、晉級、冠軍與排行榜動畫及英文播報。投屏時若沒有聲音，移動滑鼠或輕觸螢幕，點選右下角「開啟英文播報」。用範例資料播放，不會影響賽事，也不會出現在電視上；可以先換上選手名稱看效果。</p>
        <Suspense fallback={<Loading label="正在載入字卡動畫預覽" />}>
          <MotionPreview />
        </Suspense>
      </section>

      <FormDialog open={adding} title="新增投屏螢幕" onClose={() => setAdding(false)}>
        <form className="stack" onSubmit={submit}>
          <label className="field">
            <span className="field-label">名稱</span>
            <input className="input" value={name} maxLength={40} required placeholder="例：櫃台電視" onChange={(e) => setName(e.target.value)} />
            <span className="field-hint">方便分辨是哪一台電視。</span>
          </label>
          {create.error && <ErrorNote message={create.error} />}
          <div className="cluster">
            <button type="submit" className="btn" disabled={create.pending}>
              {create.pending ? '產生中…' : '產生投屏網址'}
            </button>
            <button type="button" className="btn btn-outline" onClick={() => setAdding(false)}>
              取消
            </button>
          </div>
        </form>
      </FormDialog>
      <UrlDialog screen={shown} onClose={() => setShown(null)} />
    </div>
  );
}
