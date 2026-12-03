import type { ReactNode } from 'react';
import '@fontsource-variable/archivo/wdth.css';
import styles from './PlayerPass.module.css';

/** 選手登入證主題的頁面根節點：我的頁與選手簡介頁共用 */
export const passTheme = styles.theme;
export const passWide = styles.wide;
export const passLead = styles.lead;

/** label 是標題給螢幕閱讀器的名稱；畫面上的 title 是標語時，用 label 保留頁面名稱。
    不需要中文小標的頁面只給 label、不給 title */
export function PassHero({ eyebrow, word, punch, title, label = title, aside }: { eyebrow: string; word: string; punch: string; aside?: ReactNode } & ({ title: string; label?: string } | { title?: undefined; label: string })) {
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
      {title && (
        <p className={styles.heroTitle} aria-hidden="true">
          {title}
        </p>
      )}
    </header>
  );
}

export function PassSectionHead({ en, zh, id, as: Tag = 'h2' }: { en: string; zh: ReactNode; id?: string; as?: 'h2' | 'h3' }) {
  return (
    <Tag id={id} className={styles.sectionHead}>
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

/** 賽季第 1–10 名的英文序數簡寫，取代卡片頂端的「Player Pass」 */
export function passOrdinal(rank: number): string {
  const tail = rank % 100 >= 11 && rank % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[rank % 10] ?? 'th';
  return `${rank}${tail}`;
}

/** 本賽季的個人名次：0 為特別展示，其餘取各遊戲中最好的名次；沒有名次為 null */
export function seasonStanding(rows: readonly { seasonId: number; rank: number }[], currentSeasonId: number | null): number | null {
  const current = rows.filter((r) => r.seasonId === currentSeasonId && r.rank >= 0);
  if (current.some((r) => r.rank === 0)) return 0;
  const ranks = current.map((r) => r.rank);
  return ranks.length ? Math.min(...ranks) : null;
}

/** 卡片配色分級：前三名用金銀銅，第 4–10 名用星雲紫 */
function passTier(rank: number | null | undefined): string | undefined {
  if (rank === 1 || rank === 2 || rank === 3) return String(rank);
  if (rank && rank >= 4 && rank <= 10) return 'top';
  return undefined;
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
  seasonRank = null,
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
  /** 本賽季個人名次：1–10 名卡片分級變色並換上序數標籤，0 為特別展示只加標記 */
  seasonRank?: number | null;
}) {
  const tier = passTier(seasonRank);
  const featured = seasonRank === 0;
  return (
    // 發光放在外層：卡片本身有 clip-path，會把自己的 drop-shadow 一起裁掉
    <div className={styles.glow} data-tier={tier}>
      <section className={styles.pc} data-tier={tier} aria-labelledby={titleId}>
        <div className={styles.face}>
          <i className={styles.hole} aria-hidden="true" />
          <div className={`${styles.wide} ${styles.bar}`}>
            <b>FUNPLANET</b>
            {tier ? <span className={styles.kickerRank} aria-label={`本賽季第 ${seasonRank} 名`}>{passOrdinal(seasonRank!)}</span> : <span>{kicker}</span>}
          </div>
          <div className={styles.photo}>
            {(no || featured) && (
              <span className={styles.tags}>
                {no && <span className={`${styles.wide} ${styles.no}`}>{no}</span>}
                {featured && <span className={`${styles.wide} ${styles.featured}`} aria-label="本賽季特別展示">Featured</span>}
              </span>
            )}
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
    </div>
  );
}

export function PassQr({ src, alt }: { src: string; alt: string }) {
  return <img className={styles.qr} src={src} alt={alt} width={176} height={176} />;
}
