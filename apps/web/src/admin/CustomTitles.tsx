import { CustomTitlePrompt } from './CustomTitlePrompt';
import { TitleRecipients } from './TitleRecipients';
import { customTitleRef, type CustomTitleConfig } from '@funplanet/shared';
import { useState } from 'react';
import { TitleImageInput, appendTitleImage, type TitleImageSelection } from './TitleImageInput';
import { TitleBadge } from '../components/TitleBadge';
import { ErrorNote, Loading } from '../components/marks';
import { del, patch, post, put } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';
import frameStyles from './AvatarFrames.module.css';
import styles from './CustomTitles.module.css';
import { useConfirm } from '../components/ConfirmDialog';

function Preview({ staticUrl, animatedUrl }: { staticUrl: string | null; animatedUrl: string | null }) {
  return <div className={styles.preview}>
    <p className={styles.sample}>
      星際選手
      {staticUrl ? <TitleBadge title={{ id: 'preview', image: { staticUrl, animatedUrl } }} className={styles.previewPlate} /> : <span className="muted">上傳後顯示在這裡</span>}
    </p>
  </div>;
}

function CreateTitle({ onCreated }: { onCreated: (title: CustomTitleConfig) => void }) {
  const [name, setName] = useState('');
  const [image, setImage] = useState<TitleImageSelection | null>(null);
  const create = useAction(async () => {
    if (!image) throw new Error('請上傳稱號圖片');
    const body = new FormData();
    appendTitleImage(body, image);
    body.append('name', name.trim());
    onCreated(await post<CustomTitleConfig>('/staff/custom-titles', body));
  });
  return <form className={frameStyles.editor} onSubmit={(event) => { event.preventDefault(); void create.run(); }}>
    <h2>新增稱號</h2>
    <fieldset className={frameStyles.fields} disabled={create.pending}>
      <label className="field">
        <span className="field-label">稱號名稱</span>
        <input className="input" value={name} required maxLength={40} onChange={(event) => setName(event.target.value)} />
      </label>
      <TitleImageInput onChange={setImage} />
      <div><button type="submit" className="btn" disabled={!image}>{create.pending ? '建立中…' : '建立稱號'}</button></div>
    </fieldset>
    {create.error && <ErrorNote message={create.error} />}
  </form>;
}

function Editor({ title, onUpdate, onDelete }: { title: CustomTitleConfig; onUpdate: (title: CustomTitleConfig, message: string) => void; onDelete: () => void }) {
  const { confirm, dialog } = useConfirm();
  const [name, setName] = useState(title.name);
  const [image, setImage] = useState<TitleImageSelection | null>(null);
  const action = useAction(async (kind: 'delete' | 'assets' | 'toggle' | 'name') => {
    const base = `/staff/custom-titles/${title.id}`;
    if (kind === 'delete') {
      if (!(await confirm({ title: '刪除稱號', confirmLabel: '刪除這個稱號', body: `「${title.name}」刪除後無法復原，已發給會員的這個稱號和配戴設定會一併移除。只想暫時不給用的話，請改用「停用」。` }))) return;
      await del(base);
      onDelete();
      return;
    }
    let result: CustomTitleConfig;
    if (kind === 'assets') {
      if (!image) throw new Error('請先選擇稱號圖片');
      const body = new FormData();
      appendTitleImage(body, image);
      result = await put<CustomTitleConfig>(`${base}/assets`, body);
    } else if (kind === 'name') {
      result = await patch<CustomTitleConfig>(base, { name: name.trim() });
    } else {
      result = await patch<CustomTitleConfig>(base, { enabled: !title.enabled });
    }
    onUpdate(result, kind === 'name' ? '稱號名稱已更新' : kind === 'assets' ? '圖片已更新' : result.enabled ? '稱號已啟用' : '稱號已停用');
  });
  return <form className={frameStyles.editor} onSubmit={(event) => { event.preventDefault(); void action.run('assets'); }}>
    <Preview staticUrl={title.staticUrl} animatedUrl={title.animatedUrl} />
    <p className="field-hint">預覽不受啟用狀態影響。</p>
    <fieldset disabled={action.pending} className={frameStyles.fields}>
      <label className="field">
        <span className="field-label">稱號名稱</span>
        <input className="input" value={name} maxLength={40} onChange={(event) => setName(event.target.value)} />
      </label>
      <div><button className="btn" type="button" disabled={!name.trim() || name.trim() === title.name} onClick={() => void action.run('name')}>儲存名稱</button></div>
      <TitleImageInput onChange={setImage} />
      <div className={frameStyles.actions}>
        <button className="btn" type="submit" disabled={!image}>{action.pending ? '處理中…' : '儲存圖片'}</button>
        <button className="btn" type="button" onClick={() => void action.run('toggle')}>{title.enabled ? '停用稱號' : '啟用稱號'}</button>
        <button className="btn btn-outline" type="button" onClick={() => void action.run('delete')}>刪除稱號</button>
      </div>
    </fieldset>
    <p className="field-hint">停用後暫時無法配戴，已發送資格仍保留。已配戴者會暫時不顯示這個稱號。</p>
    {action.error && <ErrorNote message={action.error} />}
    {dialog}
  </form>;
}

export function CustomTitles() {
  const resource = useResource<CustomTitleConfig[]>('/staff/custom-titles');
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);
  if (!resource.data) return resource.error ? <ErrorNote message={resource.error} onRetry={resource.reload} /> : <Loading />;
  const onUpdate = (title: CustomTitleConfig, message: string) => {
    resource.setData(resource.data!.some((row) => row.id === title.id) ? resource.data!.map((row) => row.id === title.id ? title : row) : [title, ...resource.data!]);
    setNotice(message);
  };
  return <>
    <p className="page-lede">上傳稱號圖片，發送給指定會員。會員在稱號頁自行配戴，圖片會出現在個人頁與排名。</p>
    <CustomTitlePrompt />
    <p role="status" className={notice ? 'notice' : undefined}>{notice}</p>
    <div className={frameStyles.actions}><button className="btn" type="button" onClick={() => setCreating(!creating)}>{creating ? '取消新增' : '新增稱號'}</button></div>
    {creating && <CreateTitle onCreated={(title) => { onUpdate(title, '已建立，請選擇會員發送'); setCreating(false); setSelected(title.id); }} />}
    <section className="section">
      <h2 className="section-title">自訂稱號</h2>
      {!resource.data.length && <p className="muted">尚未建立稱號。</p>}
      <ul className={frameStyles.list}>{resource.data.map((title) => <li key={title.id} className={frameStyles.item}>
        <button type="button" className={`${frameStyles.row} ${styles.entry}`} aria-expanded={selected === title.id} aria-controls={`title-editor-${title.id}`} onClick={() => { setSelected(selected === title.id ? null : title.id); setNotice(''); }}>
          <TitleBadge title={customTitleRef(title)} className={styles.thumb} />
          <strong>{title.name}</strong>
          <span className={`${frameStyles.status} ${styles.status}`}>{title.enabled ? '啟用中' : '已停用'}</span>
          <span>{selected === title.id ? '收合' : '編輯'}</span>
        </button>
        <div id={`title-editor-${title.id}`} hidden={selected !== title.id}>
          {selected === title.id && <>
            <Editor key={`${title.id}-${title.updatedAt}`} title={title} onUpdate={onUpdate} onDelete={() => {
                resource.setData(resource.data!.filter((row) => row.id !== title.id));
                setSelected(null);
                setNotice('稱號已刪除');
              }} />
            <TitleRecipients title={title} />
          </>}
        </div>
      </li>)}</ul>
    </section>
  </>;
}
