import { customTitleRef, type Member } from '@funplanet/shared';
import { ErrorNote } from './marks';
import { TitleBadge } from './TitleBadge';
import { put } from '../lib/api';
import { useAction } from '../lib/hooks';
import styles from './MyAvatarFrames.module.css';

export function MyCustomTitles({ member, onSaved }: { member: Member; onSaved: (member: Member) => void }) {
  const equip = useAction(async (titleId: string | null) => {
    onSaved(await put<Member>('/members/me/title', { titleId }));
  });
  return <section className="section" aria-label="我的稱號">
    <h2 className="section-title">我的稱號</h2>
    <p className="field-hint">這裡是管理員發送給你的稱號。配戴後會顯示在個人頁與排名，並換下目前的成就稱號；不會改動頭像框。取下後恢復未配戴。</p>
    {!member.customTitles.length && <p className="muted">尚未收到稱號。</p>}
    <ul className={styles.list}>{member.customTitles.map((title) => {
      const worn = member.equippedTitleId === title.id;
      return <li className={styles.row} key={title.id}>
        <span className={styles.name}>
          <strong>{title.name}</strong>
          <TitleBadge title={customTitleRef(title)} />
          {!title.enabled && <small>暫停使用</small>}
        </span>
        {worn ? <>
          <span>{title.enabled ? '配戴中' : '已選擇，暫停顯示'}</span>
          <button type="button" className="btn-link" disabled={equip.pending} onClick={() => void equip.run(null)}>取下</button>
        </> : <button type="button" className="btn btn-outline btn-small" disabled={equip.pending || !title.enabled} onClick={() => void equip.run(title.id)}>配戴</button>}
      </li>;
    })}</ul>
    {equip.error && <ErrorNote message={equip.error} />}
  </section>;
}
