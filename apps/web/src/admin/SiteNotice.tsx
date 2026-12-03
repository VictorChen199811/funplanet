import type { StaffSiteNotice } from '@funplanet/shared';
import { useEffect, useState } from 'react';
import { ErrorNote, Loading } from '../components/marks';
import { api, patch } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';
import styles from './admin.module.css';

export function SiteNoticeSettings() {
  const notice = useResource<StaffSiteNotice>('/staff/notice');
  const [draft, setDraft] = useState({ active: false, title: '', body: '' });
  const [saved, setSaved] = useState(false);
  const save = useAction(() => patch<StaffSiteNotice>('/staff/notice', draft));
  const upload = useAction((file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('只接受 PNG、JPG 或 WebP 圖片');
    if (file.size > 2 * 1024 * 1024) throw new Error('圖片不可超過 2MB');
    const body = new FormData();
    body.append('notice', file);
    return api<StaffSiteNotice>('/staff/notice/image', { method: 'POST', body });
  });
  const remove = useAction(() => api<StaffSiteNotice>('/staff/notice/image', { method: 'DELETE' }));

  useEffect(() => {
    if (!notice.data) return;
    setDraft({ active: notice.data.active, title: notice.data.title, body: notice.data.body });
  }, [notice.data]);

  const apply = (next: StaffSiteNotice) => {
    notice.setData(next);
    setSaved(false);
  };

  if (notice.loading && !notice.data) return <Loading label="正在載入公告" />;
  if (notice.error && !notice.data) return <ErrorNote message={notice.error} onRetry={notice.reload} />;

  return (
    <section className="section" aria-labelledby="site-notice">
      <h2 id="site-notice" className="section-title">
        公告
      </h2>
      <p className="page-lede">選手打開前台會看到這則公告。關掉之後，下次進站還會出現。登入的會員可以選今日不再顯示，當天就不再跳出；公告一改，當天也會再出現。</p>
      <form
        className={`stack ${styles.formMeasure}`}
        onSubmit={async (event) => {
          event.preventDefault();
          const next = await save.run();
          if (next) {
            apply(next);
            setSaved(true);
          }
        }}
      >
        <label className="check">
          <input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} />
          進站時顯示
        </label>
        <label className="field">
          <span className="field-label">標題</span>
          <input className="input" value={draft.title} maxLength={40} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">內文</span>
          <textarea className="textarea" value={draft.body} maxLength={600} rows={4} onChange={(event) => setDraft({ ...draft, body: event.target.value })} />
          <span className="field-hint">標題、內文、圖片都空著時，即使勾了顯示，前台也不會出現視窗。</span>
        </label>
        <div className="field">
          <span className="field-label">圖片</span>
          <span className="field-hint">PNG、JPG 或 WebP，2MB 以內。上傳後立刻換上，不用再按儲存。</span>
          {notice.data?.imageUrl ? <img className={styles.poster} src={notice.data.imageUrl} alt={draft.title || '公告'} /> : <p className="muted">還沒有圖片。</p>}
          <div className="cluster">
            <label className="btn btn-outline btn-small">
              {upload.pending ? '上傳中' : notice.data?.imageUrl ? '更換圖片' : '上傳圖片'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="visually-hidden"
                disabled={upload.pending}
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file) return;
                  const next = await upload.run(file);
                  if (next) apply(next);
                }}
              />
            </label>
            {notice.data?.imageUrl && (
              <button
                type="button"
                className="btn btn-outline btn-small"
                disabled={remove.pending}
                onClick={async () => {
                  const next = await remove.run();
                  if (next) apply(next);
                }}
              >
                移除圖片
              </button>
            )}
          </div>
          {(upload.error || remove.error) && <ErrorNote message={upload.error ?? remove.error ?? ''} />}
        </div>
        <div className="cluster">
          <button type="submit" className="btn" disabled={save.pending}>
            儲存公告
          </button>
          {saved && <span role="status">已儲存</span>}
        </div>
        {save.error && <ErrorNote message={save.error} />}
      </form>
    </section>
  );
}
