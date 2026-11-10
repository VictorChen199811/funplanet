import type { Member } from '@funplanet/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { canPromptInstall, homeScreenKind, isStandalone, promptInstall, subscribeInstallPrompt } from '../lib/homeScreenInstall';
import { Avatar } from './Avatar';
import styles from './HomeScreenGuide.module.css';

const STEPS: Record<'ios-safari' | 'ios-other' | 'android', string[]> = {
  'ios-safari': ['點底列的「分享」', '選「加入主畫面」，再點「加入」'],
  'ios-other': ['點右上角的「分享」', '選「加入主畫面」，再點「加入」'],
  android: ['點右上角選單', '選「加入主畫面」'],
};

export function HomeScreenGuide({ open, member, onLater }: { open: boolean; member: Member; onLater: () => void }) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onLaterRef = useRef(onLater);
  onLaterRef.current = onLater;
  const [kind] = useState(homeScreenKind);
  const [promptReady, setPromptReady] = useState(canPromptInstall);
  const [stillHere, setStillHere] = useState(false);
  const [copied, setCopied] = useState(false);
  const url = `${location.origin}/`;

  useEffect(() => subscribeInstallPrompt(() => setPromptReady(canPromptInstall())), []);

  useEffect(() => {
    if (!open) return;
    const node = dialogRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    node?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onLaterRef.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = [...node.querySelectorAll<HTMLElement>('button, a[href], input')].filter((item) => !item.hasAttribute('disabled'));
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

  if (!open) return null;

  const confirmInstalled = () => {
    if (isStandalone()) onLater();
    else setStillHere(true);
  };

  const install = async () => {
    const outcome = await promptInstall();
    setPromptReady(canPromptInstall());
    if (outcome === 'accepted') confirmInstalled();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const steps = kind === 'android' && promptReady ? null : kind === 'inapp' ? null : STEPS[kind];

  return createPortal(
    <div ref={dialogRef} className={styles.sheet} data-cosmos="" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <h1 id={titleId} className={styles.title}>
        放到主畫面
      </h1>
      <p className={styles.lede}>
        {kind === 'inapp' ? (
          '這個視窗不能加到主畫面。用 Safari 打開後，再加入。'
        ) : (
          <>
            比賽當天打開圖示，
            <br />
            報到碼就在第一頁。
          </>
        )}
      </p>
      <section className={styles.pass} aria-label={`${member.displayName} 的報到碼`}>
        <img className={styles.qr} src="/api/members/me/qr" alt="" width={160} height={160} />
        <div className={styles.passText}>
          <div className={styles.passHead}>
            <Avatar src={member.avatarUrl} name={member.displayName} size={44} />
            <p className={styles.passName}>{member.displayName}</p>
          </div>
          <p className="num">選手編號 {member.memberNo}</p>
          {member.team && (
            <p>
              {member.team.name}
              {member.isCaptain && '　隊長'}
            </p>
          )}
        </div>
      </section>
      {steps && (
        <ol className={styles.steps}>
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
      {kind === 'inapp' && (
        <p className={styles.url}>
          <span className={styles.urlText}>{url}</span>
        </p>
      )}
      <div className={styles.foot}>
        {copied && <p role="status">已複製。貼到 Safari 打開。</p>}
        {stillHere && (
          <p className={styles.still} role="status">
            還在瀏覽器裡。從主畫面的 FUNPLANET 圖示打開，這張卡會收起來。
          </p>
        )}
        <div className={styles.actions}>
          {kind === 'inapp' ? (
            <button type="button" className="btn" onClick={() => void copy()}>
              {copied ? '已複製' : '複製連結'}
            </button>
          ) : kind === 'android' && promptReady ? (
            <button type="button" className="btn" onClick={() => void install()}>
              加入主畫面
            </button>
          ) : (
            <button type="button" className="btn" onClick={confirmInstalled}>
              我已加入
            </button>
          )}
          <button type="button" className={`btn-link ${styles.later}`} onClick={onLater}>
            稍後再說
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
