import {
  HALL_OF_FAME_CATEGORY_LABELS,
  HALL_OF_FAME_KIND_LABELS,
  type HallOfFameBackground,
  type HallOfFameFrameConfig,
  type HallOfFameStaffEntry,
} from '@funplanet/shared';
import { useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useParams } from 'react-router';
import { HallOfFamePhoto } from '../components/HallOfFamePhoto';
import { ErrorNote, Loading } from '../components/marks';
import { del, put } from '../lib/api';
import { formatDate } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './HallOfFame.module.css';

export const MAX_UPLOAD_MB = 8;

export function checkUpload(file: File | null): File {
  if (!file) throw new Error('請先選擇圖片');
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) throw new Error(`圖片不可超過 ${MAX_UPLOAD_MB}MB`);
  return file;
}

/** 伺服器能直接處理的照片格式；其他格式（例如 HEIC）先在瀏覽器轉成 JPG */
const SERVER_PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/tiff'];
export const PHOTO_ACCEPT = 'image/*,.heic,.heif';

export async function normalizePhoto(file: File | null): Promise<File | null> {
  if (!file || SERVER_PHOTO_TYPES.includes(file.type)) return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('這個瀏覽器讀不了這種圖片格式，請先另存成 JPG 或 PNG 再上傳');
  }
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!blob) throw new Error('圖片轉檔失敗，請先另存成 JPG 或 PNG 再上傳');
  return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
}

export function imageForm(file: File) {
  const body = new FormData();
  body.append('image', file);
  return body;
}

export function HallOfFameAdmin() {
  return (
    <div className="page">
      <h1 className="page-title">名人堂</h1>
      <nav className="tabs" aria-label="名人堂">
        <NavLink to="/admin/hall-of-fame" end className="tab">項目</NavLink>
        <NavLink to="/admin/hall-of-fame/appearance" className="tab">外框與背景</NavLink>
      </nav>
      <Outlet />
    </div>
  );
}

/** 項目列表：草稿與已公開都列出，最新的在前；網址帶 id 時在列表上開編輯視窗 */
export function HallOfFameList({ editDialog }: { editDialog: (id: string, onChange: () => void) => ReactNode }) {
  const { id } = useParams();
  const list = useResource<HallOfFameStaffEntry[]>('/staff/hall-of-fame');
  return (
    <>
      <p className={styles.toolbar}><Link className="btn" to="/admin/hall-of-fame/new">新增項目</Link></p>
      {list.loading && !list.data && <Loading />}
      {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}
      {list.data?.length === 0 && <p className="muted">還沒有任何名人堂項目。</p>}
      {list.data && list.data.length > 0 && (
        <ul className={styles.list}>
          {list.data.map((entry) => (
            <li key={entry.id}>
              <Link className={styles.row} to={`/admin/hall-of-fame/${entry.id}`}>
                <span className={styles.thumb}><HallOfFamePhoto thumb photoUrl={entry.photoUrl} frame={entry.frame} alt="" /></span>
                <span className={styles.rowText}>
                  <strong>{entry.title}</strong>
                  <small>
                    {HALL_OF_FAME_CATEGORY_LABELS[entry.category]} · {HALL_OF_FAME_KIND_LABELS[entry.kind]} · {formatDate(`${entry.achievedOn}T12:00:00+08:00`)}
                  </small>
                  <small>冠軍：{entry.champion || '未填寫'}</small>
                </span>
                <span className={styles.state} data-published={entry.published ? '' : undefined}>{entry.published ? '已公開' : '草稿'}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {id && editDialog(id, list.reload)}
    </>
  );
}

function FrameEditor({ frame, onUpdate }: { frame: HallOfFameFrameConfig; onUpdate: (frame: HallOfFameFrameConfig, message: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const action = useAction(async (kind: 'upload' | 'reset') => {
    const base = `/staff/hall-of-fame-frames/${frame.id}/assets`;
    const next = kind === 'upload' ? await put<HallOfFameFrameConfig>(base, imageForm(checkUpload(file))) : await del<HallOfFameFrameConfig>(base);
    setFile(null);
    setInputKey((key) => key + 1);
    onUpdate(next, kind === 'upload' ? '外框已更新' : '已還原內建外框');
  });
  return (
    <form className={styles.panel} onSubmit={(event) => { event.preventDefault(); void action.run('upload'); }}>
      <h2>{frame.name}</h2>
      <div className={styles.framePreview}><HallOfFamePhoto photoUrl={null} frame={frame} alt="外框預覽" /></div>
      <fieldset className={styles.fields} disabled={action.pending}>
        <label className="field">
          <span className="field-label">更換外框圖片</span>
          <input key={inputKey} type="file" accept="image/png,image/webp,image/gif" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        </label>
        <p className="field-hint">正方形、中央透明的 PNG、WebP 或 GIF，至少 256×256，建議 1024×1024，不超過 {MAX_UPLOAD_MB}MB。照片會鋪滿整個正方形，外框疊在上面；邊框寬度建議不超過邊長的 6%。上傳的外框以完整正方形顯示，四角不裁切（內建外框是登入證切角）。GIF 會保留動畫，並自動產生減少動態效果時用的靜態圖。</p>
        <div className={styles.actions}>
          <button className="btn" type="submit" disabled={!file}>{action.pending ? '處理中…' : '儲存外框'}</button>
          <button className="btn btn-outline btn-small" type="button" disabled={!frame.custom} onClick={() => void action.run('reset')}>還原內建外框</button>
        </div>
      </fieldset>
      {action.error && <ErrorNote message={action.error} />}
    </form>
  );
}

function BackgroundEditor() {
  const background = useResource<HallOfFameBackground>('/staff/hall-of-fame-background');
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [notice, setNotice] = useState('');
  const action = useAction(async (kind: 'upload' | 'remove') => {
    const next = kind === 'upload'
      ? await put<HallOfFameBackground>('/staff/hall-of-fame-background', imageForm(checkUpload(file)))
      : await del<HallOfFameBackground>('/staff/hall-of-fame-background');
    background.setData(next);
    setFile(null);
    setInputKey((key) => key + 1);
    setNotice(kind === 'upload' ? '背景已更新' : '背景已移除');
  });
  return (
    <form className={styles.panel} onSubmit={(event) => { event.preventDefault(); void action.run('upload'); }}>
      <h2>頁面背景</h2>
      {background.loading && !background.data && <Loading />}
      {background.data?.url ? <img className={styles.background} src={background.data.url} alt="目前的名人堂背景" /> : background.data && <p className="muted">尚未設定背景，前台使用預設的金色光暈。</p>}
      <fieldset className={styles.fields} disabled={action.pending}>
        <label className="field">
          <span className="field-label">上傳背景</span>
          <input key={inputKey} type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        </label>
        <p className="field-hint">顯示在名人堂頁面最上方，橫向圖片，建議 1600×900。下緣會漸層融入頁面底色，重要內容請放在上半部。</p>
        <div className={styles.actions}>
          <button className="btn" type="submit" disabled={!file}>{action.pending ? '處理中…' : '儲存背景'}</button>
          <button className="btn btn-outline btn-small" type="button" disabled={!background.data?.url} onClick={() => void action.run('remove')}>移除背景</button>
        </div>
      </fieldset>
      <p role="status">{notice}</p>
      {action.error && <ErrorNote message={action.error} />}
    </form>
  );
}

export function HallOfFameAppearance() {
  const frames = useResource<HallOfFameFrameConfig[]>('/staff/hall-of-fame-frames');
  const [notice, setNotice] = useState('');
  return (
    <div className={styles.appearance}>
      <BackgroundEditor />
      {frames.loading && !frames.data && <Loading />}
      {frames.error && <ErrorNote message={frames.error} onRetry={frames.reload} />}
      {frames.data?.map((frame) => (
        <FrameEditor
          key={frame.id}
          frame={frame}
          onUpdate={(next, message) => {
            frames.setData(frames.data!.map((item) => (item.id === next.id ? next : item)));
            setNotice(message);
          }}
        />
      ))}
      <p role="status">{notice}</p>
    </div>
  );
}
