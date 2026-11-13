import type { Member } from '@funplanet/shared';
import { Avatar } from './Avatar';
import { ErrorNote } from './marks';
import { put } from '../lib/api';
import { useAction } from '../lib/hooks';
import styles from './MyAvatarFrames.module.css';

export function MyAvatarFrames({ member, onSaved }: { member: Member; onSaved: (member: Member) => void }) {
  const equip = useAction(async (frameId: string | null) => {
    onSaved(await put<Member>('/members/me/avatar-frame', { frameId }));
  });
  return <section className="section" aria-label="我的頭像框">
    <h2 className="section-title">我的頭像框</h2>
    <p className="field-hint">這裡是管理員發送給你的頭像框。配戴不會改變稱號或暱稱特效；取下後恢復原本可用的框。</p>
    {!member.avatarFrames.length && <p className="muted">尚未收到自訂頭像框。</p>}
    <ul className={styles.list}>{member.avatarFrames.map((frame) => <li className={styles.row} key={frame.id}>
      <Avatar src={member.avatarUrl} name={member.displayName} customFrameId={frame.id} size={64} animated={false} />
      <span className={styles.name}>{frame.name}{!frame.enabled && <small>暫停使用</small>}</span>
      {member.equippedFrameId === frame.id ? <>
        <span>{frame.enabled ? '配戴中' : '已選擇，暫停顯示'}</span>
        <button className="btn-link" disabled={equip.pending} onClick={() => void equip.run(null)}>取下</button>
      </> : <button className="btn btn-outline btn-small" disabled={equip.pending || !frame.enabled} onClick={() => void equip.run(frame.id)}>配戴</button>}
    </li>)}</ul>
    {equip.error && <ErrorNote message={equip.error} />}
  </section>;
}
