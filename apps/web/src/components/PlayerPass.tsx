import type { ReactNode } from 'react';
import '@fontsource-variable/archivo/wdth.css';
import styles from './PlayerPass.module.css';

/** 選手登入證主題的頁面根節點：我的頁與選手簡介頁共用 */
export const passTheme = styles.theme;
export const passWide = styles.wide;
export const passLead = styles.lead;

/** label 是標題給螢幕閱讀器的名稱；畫面上的 title 是標語時，用 label 保留頁面名稱 */
export function PassHero({ eyebrow, word, punch, title, label = title, aside }: { eyebrow: string; word: string; punch: string; title: string; label?: string; aside?: ReactNode }) {
  return (
    <header className={styles.hero}>
      <div className={styles.heroTop}>
        <p className={styles.eyebrow}>{eyebrow}</p>
        {aside}
      </div>
      <h1 className={styles.heroHead} aria-label={label}>
        <span className={`${styles.wide} ${styles.heroWord}`} aria-hidden="true">
          {word}
        </span>
        <span className={`${styles.wide} ${styles.heroPunch}`} aria-hidden="true">
          {punch}
        </span>
      </h1>
      <p className={styles.heroTitle} aria-hidden="true">
        {title}
      </p>
    </header>
  );
}

export function PassSectionHead({ en, zh, as: Tag = 'h2' }: { en: string; zh: string; as?: 'h2' | 'h3' }) {
  return (
    <Tag className={styles.sectionHead}>
      <span className={`${styles.wide} ${styles.sectionEn}`} aria-hidden="true">
        {en}
      </span>
      {zh}
    </Tag>
  );
}

export function rankLabel(rank: number): string {
  if (rank === 1) return '冠軍';
  if (rank === 2) return '亞軍';
  if (rank === 3) return '季軍';
  return `第 ${rank} 名`;
}

export function passMonth(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export interface PassBest {
  rank: number;
  eventName: string;
  date: string;
}

/** 選手登入證卡片。media 放報到碼（我的頁）或頭像（選手簡介頁） */
export function PassCard({
  titleId,
  no,
  badge,
  badgeOn = false,
  media,
  name,
  team,
  bio,
  best,
  kicker = 'Player Pass',
  gold = false,
}: {
  titleId: string;
  no: string | null;
  badge: string;
  badgeOn?: boolean;
  media: ReactNode;
  name: ReactNode;
  team: string | null;
  bio?: string;
  best: PassBest | null;
  /** 卡片頂端右側的英文標籤 */
  kicker?: string;
  /** 名字改用恆星金（榮譽用，例如名人堂冠軍） */
  gold?: boolean;
}) {
  return (
    <section className={styles.pc} aria-labelledby={titleId}>
      <div className={styles.face}>
        <i className={styles.hole} aria-hidden="true" />
        <div className={`${styles.wide} ${styles.bar}`}>
          <b>FUNPLANET</b>
          <span>{kicker}</span>
        </div>
        <div className={styles.photo}>
          {no && <span className={`${styles.wide} ${styles.no}`}>{no}</span>}
          <span className={badgeOn ? styles.badge : `${styles.badge} ${styles.badgeOff}`}>{badge}</span>
          {media}
        </div>
        <div className={styles.names}>
          <h2 id={titleId} className={gold ? `${styles.nick} ${styles.nickGold}` : styles.nick}>
            {name}
          </h2>
          <p className={styles.real}>
            <span className={styles.realTeam}>{team ?? '無所屬戰隊'}</span>
          </p>
          {bio && <p className={styles.passBio}>{bio}</p>}
        </div>
        <div className={styles.rec}>
          <div className={styles.recCol}>
            <div className={`${styles.wide} ${styles.lbl}`}>Best</div>
            <div className={best ? `${styles.res} ${styles.resGold}` : styles.res}>{best ? rankLabel(best.rank) : '—'}</div>
          </div>
          <div className={styles.recCol}>
            <div className={`${styles.wide} ${styles.lbl}`}>{best ? `Event · ${passMonth(best.date)}` : 'Event'}</div>
            <div className={styles.ev}>{best ? best.eventName : '還沒有完賽紀錄'}</div>
          </div>
        </div>
      </div>
      <div className={styles.holo} aria-hidden="true" />
    </section>
  );
}

export function PassQr({ src, alt }: { src: string; alt: string }) {
  return <img className={styles.qr} src={src} alt={alt} width={176} height={176} />;
}
