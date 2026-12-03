import type { AvatarFrameConfig, AvatarFrameRecipient } from '@funplanet/shared';
import { useState } from 'react';
import { ErrorNote, Loading } from '../components/marks';
import { del, put } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';
import styles from './AvatarFrames.module.css';

type Player = { id: number; displayName: string; memberNo: string; email: string | null };
export function FrameRecipients({ frame }: { frame: AvatarFrameConfig }) {
  const base = `/staff/avatar-frames/${frame.id}/recipients`;
  const recipients = useResource<AvatarFrameRecipient[]>(base);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Player | null>(null);
  const [notice, setNotice] = useState('');
  const results = useResource<Player[]>(query ? `/staff/players?q=${encodeURIComponent(query)}` : null);
  const change = useAction(async (person: { id: number; displayName: string }, revoke: boolean) => {
    const rows = revoke ? await del<AvatarFrameRecipient[]>(`${base}/${person.id}`) : await put<AvatarFrameRecipient[]>(`${base}/${person.id}`, {});
    recipients.setData(rows);
    setNotice(revoke ? `已收回 ${person.displayName} 的「${frame.name}」` : `已將「${frame.name}」發送給 ${person.displayName}`);
    setSelected(null);
  });
  return <section className={styles.editor} aria-label={`${frame.name}發送管理`}>
    <h3>發送給指定會員</h3>
    <p className="field-hint">發送後，會員可在「我的頭像框」自行配戴。收回後會移除使用資格；已配戴者會改回原本可用的框。</p>
    <form className={styles.actions} onSubmit={(event) => { event.preventDefault(); setQuery(search.trim()); setSelected(null); }}>
      <label className="field"><span className="field-label">搜尋會員</span>
        <input className="input" maxLength={40} value={search} placeholder="名稱、會員編號或 Email" onChange={(event) => setSearch(event.target.value)} />
      </label>
      <button className="btn btn-outline" disabled={!search.trim()} type="submit">搜尋</button>
    </form>
    {results.loading && query && <Loading />}
    {results.error && <ErrorNote message={results.error} onRetry={results.reload} />}
    {results.data && !results.loading && <>
      <p className="field-hint">{results.data.length ? '選擇一位會員後按「發送頭像框」。最多顯示 40 筆，請使用會員編號縮小範圍。' : '找不到符合的會員。'}</p>
      <ul className={styles.recipients}>{results.data.map((person) => {
        const owned = recipients.data?.some((row) => row.userId === person.id);
        return <li key={person.id}><label className={styles.actions}>
          <input type="radio" name={`recipient-${frame.id}`} checked={selected?.id === person.id} disabled={owned || change.pending || !recipients.data} onChange={() => setSelected(person)} />
          <span>{person.displayName}（{person.memberNo}）{owned && ' · 已取得'}<small className="muted">{person.email}</small></span>
        </label></li>;
      })}</ul>
    </>}
    {selected && <p>收件會員：<strong>{selected.displayName}（{selected.memberNo}）</strong></p>}
    <div><button className="btn" disabled={!selected || !frame.enabled || change.pending} onClick={() => selected && void change.run(selected, false)}>發送頭像框</button></div>
    {!frame.enabled && <p className="field-hint">此框已停用，請先啟用再發送。</p>}
    <p role="status">{notice}</p>
    {change.error && <ErrorNote message={change.error} />}
    <h3>已取得的會員（{recipients.data?.length ?? 0}）</h3>
    {recipients.loading && !recipients.data && <Loading />}
    {recipients.error && <ErrorNote message={recipients.error} onRetry={recipients.reload} />}
    {recipients.data?.length === 0 && <p className="muted">尚未發送給任何會員。</p>}
    <ul className={styles.recipients}>{recipients.data?.map((person) => <li key={person.userId} className={styles.actions}>
      <span>{person.displayName}（{person.memberNo}）</span>
      <button className="btn btn-outline btn-small" disabled={change.pending} aria-label={`收回 ${person.displayName} 的頭像框`} onClick={() => void change.run({ id: person.userId, displayName: person.displayName }, true)}>收回</button>
    </li>)}</ul>
  </section>;
}
