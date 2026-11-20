import type { Member } from '@funplanet/shared';
import { ErrorNote } from './marks';
import { put } from '../lib/api';
import { useAction } from '../lib/hooks';
import styles from './MyAvatarFrames.module.css';

export function MyRankingBars({ member, onSaved }: { member: Member; onSaved: (member: Member) => void }) {
  const equip = useAction(async (barId: string | null) => {
    onSaved(await put<Member>('/members/me/ranking-bar', { barId }));
  });
  return (
    <section className="section" aria-label="我的排名條">
      <h2 className="section-title">我的排名條</h2>
      <p className="section-note">這裡是管理員發送給你的排名效果。配戴後會鋪在個人排名的整列上，不會改動頭像框或稱號。取下後恢復原本的排名列。</p>
      {!member.rankingBars.length && <p className="muted">尚未收到排名條。</p>}
      <ul className={styles.list}>{member.rankingBars.map((bar) => {
        const worn = member.equippedRankingBarId === bar.id;
        return (
          <li className={styles.row} key={bar.id}>
            <picture>
              {bar.animatedUrl && <source media="(prefers-reduced-motion: reduce)" srcSet={bar.staticUrl} />}
              <img className={styles.bar} src={bar.animatedUrl ?? bar.staticUrl} alt="" onError={(event) => {
                if (event.currentTarget.getAttribute('src') !== bar.staticUrl) event.currentTarget.src = bar.staticUrl;
              }} />
            </picture>
            <span className={styles.name}><strong>{bar.name}</strong>{!bar.enabled && <small>暫停使用</small>}</span>
            {worn ? (
              <>
                <span>{bar.enabled ? '配戴中' : '已選擇，暫停顯示'}</span>
                <button type="button" className="btn-link" disabled={equip.pending} onClick={() => void equip.run(null)}>取下</button>
              </>
            ) : (
              <button type="button" className="btn btn-outline btn-small" disabled={equip.pending || !bar.enabled} onClick={() => void equip.run(bar.id)}>配戴</button>
            )}
          </li>
        );
      })}</ul>
      {equip.error && <ErrorNote message={equip.error} />}
    </section>
  );
}
