import type { Member, Notification } from '@funplanet/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { post } from '../lib/api';
import { useApp } from '../lib/app';
import { formatDay, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { disablePush, enablePush, pushState, type PushState } from '../lib/push';
import { ErrorNote, Loading } from './marks';
import { StampLink } from './StampLink';
import styles from './NotificationBell.module.css';

const POLL_MS = 60_000;

type Kind = 'match' | 'reward' | 'cancel' | 'other';

const ICONS: Record<Kind, string> = {
  match: 'M13 3 5 14h6l-1 7 8-11h-6l1-7Z',
  reward: 'M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3Z',
  cancel: 'M6 6l12 12M18 6 6 18',
  other: 'M12 8v5M12 16.5v.1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z',
};

/** 通知沒有類別欄位，圖示依標題判斷；認不出來的用一般圖示 */
function kindOf(title: string): Kind {
  if (title.includes('取消')) return 'cancel';
  if (/點數|兌換券|裝飾|稱號/.test(title)) return 'reward';
  if (/對戰|比賽|賽程|對手|正取/.test(title)) return 'match';
  return 'other';
}

function Notifications({ list, onNavigate }: { list: Notification[]; onNavigate: () => void }) {
  if (list.length === 0) return <p className={styles.empty}>目前沒有通知。</p>;
  return (
    <ul className={styles.cards}>
      {list.map((n) => {
        const kind = kindOf(n.title);
        return (
          <li key={n.id} className={n.readAt ? styles.card : `${styles.card} ${styles.cardNew}`}>
            <span className={styles.avatar} data-kind={kind} aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d={ICONS[kind]} />
              </svg>
            </span>
            <div className={styles.copy}>
              <div className={styles.cardTop}>
                <div>
                  {!n.readAt && <span className={styles.newMark}>新</span>}
                  <h3 className={styles.headline}>{n.title}</h3>
                </div>
                <time className={styles.date} dateTime={n.createdAt}>
                  <span>{formatDay(n.createdAt)}</span>
                  <span>{formatTime(n.createdAt)}</span>
                </time>
              </div>
              <p className={styles.text}>{n.body}</p>
              {n.eventId && (
                <Link className={styles.more} to={`/events/${n.eventId}`} onClick={onNavigate}>
                  查看賽事
                </Link>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function PushToggle() {
  const { config } = useApp();
  const [state, setState] = useState<PushState | null>(null);
  const toggle = useAction(async () => setState(state === 'on' ? await disablePush() : await enablePush(config.pushPublicKey!)));
  useEffect(() => {
    void pushState().then(setState);
  }, []);
  if (!config.pushPublicKey || !state) return null;

  const hint: Record<PushState, string> = {
    unsupported: '這個瀏覽器不支援推播。iPhone 需先把網站加入主畫面。',
    unavailable: '推播需要在正式網址開啟網站後才能使用。',
    denied: '你已封鎖這個網站的通知，請到瀏覽器設定中重新允許。',
    off: '候補轉正取、開始對戰或賽事取消時，用手機通知提醒你。',
    on: '已開啟。候補轉正取、開始對戰或賽事取消時，會通知這台裝置。',
  };
  const canToggle = state === 'on' || state === 'off';
  return (
    <div className={styles.push}>
      <p>{hint[state]}</p>
      {canToggle && (
        <button type="button" className="btn btn-outline btn-small" disabled={toggle.pending} onClick={() => toggle.run()}>
          {state === 'on' ? '關閉通知' : '開啟通知'}
        </button>
      )}
      {toggle.error && <ErrorNote message={toggle.error} />}
    </div>
  );
}

function Bell({ member }: { member: Member }) {
  const { config } = useApp();
  const [open, setOpen] = useState(false);
  // 面板開著時不更新，未讀標示才不會看到一半消失
  const notices = useResource<Notification[]>('/members/notifications', { pollMs: open ? undefined : POLL_MS });
  const unread = notices.data?.filter((n) => !n.readAt).length ?? 0;
  const [markedRead, setMarkedRead] = useState(false);
  const shown = markedRead ? 0 : unread;

  const show = async () => {
    setOpen(true);
    await notices.reload();
    // 唯讀檢視會員時不能替對方標成已讀
    if (member.viewAs) return;
    await post('/members/notifications/read').then(
      () => setMarkedRead(true),
      () => {},
    );
  };

  // 關上面板後才把清單標成已讀；已讀請求可能比關閉晚回來
  const { data, setData } = notices;
  useEffect(() => {
    if (open || !markedRead) return;
    const now = new Date().toISOString();
    if (data) setData(data.map((n) => (n.readAt ? n : { ...n, readAt: now })));
    setMarkedRead(false);
  }, [open, markedRead, data, setData]);

  const slotRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const titleId = useId();

  const close = () => {
    setOpen(false);
    bellRef.current?.focus();
  };

  // 面板不擋住頁面：點外面或按 Esc 收起
  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !slotRef.current?.contains(event.target)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      bellRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div
      ref={slotRef}
      className={styles.slot}
      onBlur={(event) => {
        // 用 Tab 離開面板時收起；點空白處沒有新焦點，交給 pointerdown 處理
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      {config.features.stampCard && <StampLink onNavigate={() => setOpen(false)} />}
      <button ref={bellRef} type="button" className={styles.bell} aria-haspopup="dialog" aria-controls={open ? panelId : undefined} aria-expanded={open} aria-label={shown > 0 ? `通知，${shown} 則未讀` : '通知'} onClick={() => (open ? close() : void show())}>
        <svg className={styles.icon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9Z" />
          <path d="M10 20a2.2 2.2 0 0 0 4 0" />
        </svg>
        {shown > 0 && (
          <span className={styles.badge} aria-hidden="true">
            {shown}
          </span>
        )}
      </button>
      {open && (
        <div ref={panelRef} id={panelId} className={styles.panel} role="dialog" aria-labelledby={titleId} tabIndex={-1}>
          <div className={styles.head}>
            <h2 id={titleId} className={styles.title}>
              通知
            </h2>
            <button type="button" className={styles.close} aria-label="關閉通知面板" onClick={close}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
          <div className={styles.scroll}>
            <PushToggle />
            {notices.data ? <Notifications list={notices.data} onNavigate={() => setOpen(false)} /> : notices.error ? <ErrorNote message={notices.error} /> : <Loading />}
          </div>
        </div>
      )}
    </div>
  );
}

/** 右上角的簽到表入口與通知鈴鐺，登入且填好選手資料後才顯示 */
export function NotificationBell() {
  const { member } = useApp();
  if (!member?.profileComplete) return null;
  return <Bell key={member.id} member={member} />;
}
