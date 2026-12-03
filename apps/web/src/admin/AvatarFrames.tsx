import { AvatarFramePrompt } from './AvatarFramePrompt';
import { FrameRecipients } from './FrameRecipients';
import type { AvatarFrameConfig } from '@funplanet/shared';
import { useEffect, useState } from 'react';
import { AvatarFrame, type AvatarFrameAppearance } from '../components/AvatarFrame';
import { useAvatarFrames } from '../components/avatarFrameConfig';
import { ErrorNote, Loading } from '../components/marks';
import { del, patch, post, put } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';
import styles from './AvatarFrames.module.css';
import { useConfirm } from '../components/ConfirmDialog';

function useFileUrl(file: File | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setUrl(null); return; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}
function Preview({ frame, animated, size = 112 }: { frame: AvatarFrameAppearance; animated: boolean; size?: number }) {
  return <span className={styles.preview} style={{ width: size, height: size }}>
    <span className={styles.face}>選</span><AvatarFrame frame={frame} animated={animated} />
  </span>;
}
function CreateFrame({ onCreated }: { onCreated: (frame: AvatarFrameConfig) => void }) {
  const [name, setName] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const imageUrl = useFileUrl(image);
  const create = useAction(async () => {
    if (!image || !name.trim()) throw new Error('請填寫名稱並選擇圖片');
    if (image.size > 2 * 1024 * 1024) throw new Error('圖片不可超過 2MB');
    const body = new FormData();
    body.append('name', name.trim()); body.append('image', image);
    onCreated(await post<AvatarFrameConfig>('/staff/avatar-frames', body));
  });
  return <form className={styles.editor} onSubmit={(event) => { event.preventDefault(); void create.run(); }}>
    <h2>新增自訂頭像框</h2>
    <fieldset className={styles.fields} disabled={create.pending}>
      <label className="field"><span className="field-label">頭像框名稱</span><input className="input" value={name} maxLength={40} required onChange={(event) => setName(event.target.value)} /></label>
      <label className="field"><span className="field-label">上傳頭像框</span><input type="file" accept="image/png,image/webp,image/gif" required onChange={(event) => setImage(event.target.files?.[0] ?? null)} /></label>
      <p className="field-hint">一張正方形 PNG、WebP 或 GIF，最多 2MB。建議透明背景、中央留空；GIF 會自動產生靜態備用圖。</p>
      {imageUrl && <Preview frame={{ id: 'preview', staticUrl: imageUrl, animatedUrl: null }} animated />}
      <div><button type="submit" className="btn" disabled={!image || !name.trim()}>{create.pending ? '建立中…' : '建立頭像框'}</button></div>
    </fieldset>
    {create.error && <ErrorNote message={create.error} />}
  </form>;
}
function Editor({ frame, onUpdate, onDelete }: { frame: AvatarFrameConfig; onUpdate: (frame: AvatarFrameConfig, message: string) => void; onDelete: () => void }) {
  const { confirm, dialog } = useConfirm();
  const [image, setImage] = useState<File | null>(null);
  const imageUrl = useFileUrl(image);
  const preview = imageUrl ? { ...frame, staticUrl: imageUrl, animatedUrl: null } : frame;
  const [name, setName] = useState(frame.name);
  const action = useAction(async (kind: 'delete' | 'assets' | 'toggle' | 'reset' | 'name') => {
    const base = `/staff/avatar-frames/${frame.id}`;
    if (kind === 'delete') {
      if (!(await confirm({ title: '刪除頭像框', confirmLabel: '刪除這個頭像框', body: `「${frame.name}」刪除後無法復原，已發給會員的這個頭像框和配戴設定會一併移除。只想暫時不給用的話，請改用「停用」。` }))) return;
      await del(base);
      onDelete();
      return;
    }
    let result: AvatarFrameConfig;
    if (kind === 'assets') {
      if (!image) throw new Error('請先選擇頭像框圖片');
      if (image.size > 2 * 1024 * 1024) throw new Error('每張圖片不可超過 2MB');
      const body = new FormData();
      body.append('image', image);
      result = await put<AvatarFrameConfig>(`${base}/assets`, body);
    } else if (kind === 'name') {
      result = await patch<AvatarFrameConfig>(base, { name: name.trim() });
    } else if (kind === 'toggle') {
      result = await patch<AvatarFrameConfig>(base, { enabled: !frame.enabled });
    } else {
      result = await del<AvatarFrameConfig>(`${base}/assets`);
    }
    onUpdate(result, kind === 'name' ? '名稱已儲存' : kind === 'assets' ? '圖片已儲存' : kind === 'reset' ? '已還原內建圖片' : result.enabled ? '頭像框已啟用' : '頭像框已停用');
  });
  return <form className={styles.editor} onSubmit={(event) => { event.preventDefault(); void action.run('assets'); }}>
    <div className={styles.previews}>
      <figure><Preview frame={preview} animated /><figcaption>頭像框預覽</figcaption></figure>
    </div>
    <p className="field-hint">預覽不受啟用狀態影響。</p>
    <fieldset disabled={action.pending} className={styles.fields}>
      {frame.kind === 'custom' && <div className={styles.actions}>
        <label className="field"><span className="field-label">頭像框名稱</span><input className="input" maxLength={40} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <button type="button" className="btn btn-outline" disabled={!name.trim() || name.trim() === frame.name} onClick={() => void action.run('name')}>儲存名稱</button>
      </div>}
      <label className="field"><span className="field-label">上傳頭像框</span>
        <input type="file" accept="image/png,image/webp,image/gif" onChange={(event) => setImage(event.target.files?.[0] ?? null)} />
      </label>
      <p className="field-hint">選擇一張 PNG、WebP 或 GIF，檔案不超過 2MB。請使用正方形、透明背景且中央留空的圖片。GIF 會保留動畫，系統會自動產生減少動態效果時使用的靜態圖。</p>
      <div className={styles.actions}>
        <button className="btn" type="submit" disabled={!image}>{action.pending ? '處理中…' : '儲存圖片'}</button>
        <button className="btn" type="button" onClick={() => void action.run('toggle')}>{frame.enabled ? '停用頭像框' : '啟用頭像框'}</button>
        {frame.kind === 'custom' && <button className="btn btn-outline" type="button" onClick={() => void action.run('delete')}>刪除頭像框</button>}
        {frame.kind !== 'custom' && <button className="btn btn-outline btn-small" type="button" disabled={!frame.custom} onClick={() => void action.run('reset')}>還原內建圖片</button>}
      </div>
    </fieldset>
    <p className="field-hint">{frame.kind === 'custom' ? '停用後暫時無法配戴，已發送資格仍保留。' : frame.kind === 'team' ? '停用後改用可用的稱號框，戰隊資格與配戴偏好保留。' : '停用後隱藏此框，稱號文字與暱稱特效保留。'}{frame.kind !== 'custom' && '還原圖片不會改變啟用狀態。'}</p>
    {action.error && <ErrorNote message={action.error} />}
    {dialog}
  </form>;
}
export function AvatarFrames() {
  const resource = useResource<AvatarFrameConfig[]>('/staff/avatar-frames');
  const { update } = useAvatarFrames();
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);
  if (!resource.data) return resource.error ? <ErrorNote message={resource.error} onRetry={resource.reload} /> : <Loading />;
  const onUpdate = (frame: AvatarFrameConfig, message: string) => {
    resource.setData(resource.data!.some((row) => row.id === frame.id) ? resource.data!.map((row) => row.id === frame.id ? frame : row) : [...resource.data!, frame]);
    update(frame);
    setNotice(`${frame.name}：${message}`);
  };
  return <>
    <p className="page-lede">維護稱號、戰隊與自訂頭像框。自訂框可發送給指定會員，由會員自行配戴。</p>
    <AvatarFramePrompt />
    <p role="status" className={notice ? 'notice' : undefined}>{notice}</p>
    <div className={styles.actions}><button className="btn" onClick={() => setCreating(!creating)}>{creating ? '取消新增' : '新增自訂頭像框'}</button></div>
    {creating && <CreateFrame onCreated={(frame) => { onUpdate(frame, '已建立，請選擇會員發送'); setCreating(false); setSelected(frame.id); }} />}
    {(['custom', 'title', 'team'] as const).map((kind) => <section className="section" key={kind}>
      <h2 className="section-title">{kind === 'custom' ? '自訂頭像框' : kind === 'title' ? '稱號框' : '戰隊前三名框'}</h2>
      {kind === 'custom' && !resource.data!.some((frame) => frame.kind === 'custom') && <p className="muted">尚未建立自訂頭像框。</p>}
      <ul className={styles.list}>{resource.data!.filter((frame) => frame.kind === kind).map((frame) => <li key={frame.id} className={styles.item}>
        <button type="button" className={styles.row} aria-expanded={selected === frame.id} aria-controls={`editor-${frame.id}`} onClick={() => { setSelected(selected === frame.id ? null : frame.id); setNotice(''); }}>
          <Preview frame={frame} animated={false} size={56} />
          <span className={styles.name}>{frame.name}<small>{frame.kind === 'custom' ? '管理員發送' : frame.kind === 'title' ? `稱號：${frame.name}` : `戰隊第 ${frame.id.slice(-1)} 名`}</small></span>
          <span className={styles.status}>{frame.enabled ? '啟用中' : '已停用'}<small>{frame.custom ? '自訂圖片' : '內建圖片'}</small></span>
          <span>{selected === frame.id ? '收合' : '編輯'}</span>
        </button>
        <div id={`editor-${frame.id}`} hidden={selected !== frame.id}>
          {selected === frame.id && <>
            <Editor key={`${frame.id}-${frame.updatedAt}`} frame={frame} onUpdate={onUpdate} onDelete={() => {
                resource.setData(resource.data!.filter((row) => row.id !== frame.id));
                update({ ...frame, enabled: false });
                setSelected(null);
                setNotice('頭像框已刪除');
              }} />
            {frame.kind === 'custom' && <FrameRecipients frame={frame} />}
          </>}
        </div>
      </li>)}</ul>
    </section>)}
  </>;
}
