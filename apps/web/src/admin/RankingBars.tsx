import { RankingBarRecipients } from './RankingBarRecipients';
import { RankingBarPrompt } from './RankingBarPrompt';
import type { RankingBarConfig, RankingBarImage, TeamRankingBarConfig } from '@funplanet/shared';
import { useEffect, useState } from 'react';
import { ErrorNote, Loading } from '../components/marks';
import { useApp } from '../lib/app';
import { del, patch, post, put } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';
import frameStyles from './AvatarFrames.module.css';
import styles from './RankingBars.module.css';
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

function Preview({ bar, rank = 1, name = '星際選手', sub = '戰隊名' }: { bar: RankingBarImage | null; rank?: number; name?: string; sub?: string }) {
  return (
    <div className={styles.preview} aria-hidden="true">
      {bar && <img className={styles.previewImage} src={bar.animatedUrl ?? bar.staticUrl} alt="" />}
      <span className={styles.previewRank}>{rank}</span>
      <span className={styles.previewFace}>{name.slice(0, 1)}</span>
      <span>
        <strong>{name}</strong>
        <small>{sub}</small>
      </span>
      <span className={styles.previewPoints}>6 分</span>
    </div>
  );
}

function CreateBar({ onCreated }: { onCreated: (bar: RankingBarConfig) => void }) {
  const [name, setName] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const imageUrl = useFileUrl(image);
  const create = useAction(async () => {
    if (!image) throw new Error('請上傳排名條圖片');
    if (image.size > 2 * 1024 * 1024) throw new Error('圖片不可超過 2MB');
    const body = new FormData();
    body.append('image', image);
    body.append('name', name.trim());
    onCreated(await post<RankingBarConfig>('/staff/ranking-bars', body));
  });
  return (
    <form className={frameStyles.editor} onSubmit={(event) => { event.preventDefault(); void create.run(); }}>
      <h2>新增排名條</h2>
      <Preview bar={imageUrl ? { staticUrl: imageUrl, animatedUrl: null } : null} />
      <fieldset className={frameStyles.fields} disabled={create.pending}>
        <label className="field">
          <span className="field-label">姓名條名稱</span>
          <input className="input" value={name} required maxLength={40} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">排名條圖片</span>
          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" required onChange={(event) => setImage(event.target.files?.[0] ?? null)} />
        </label>
        <p className="field-hint">圖片會鋪滿個人排名的整列。請上傳橫向 PNG、JPG、WebP 或 GIF（建議透明 PNG），寬度要大於高度，最多 2MB。建議 3:1（例如 1200×400），排行榜、選手頁與稱號頁都以 3:1 完整顯示。超過 2400×480 會自動等比例縮小；GIF 會自動產生減少動態效果時使用的靜態圖。</p>
        <div><button type="submit" className="btn" disabled={!image}>{create.pending ? '建立中…' : '建立排名條'}</button></div>
      </fieldset>
      {create.error && <ErrorNote message={create.error} />}
    </form>
  );
}

function Editor({ bar, onUpdate, onDelete }: { bar: RankingBarConfig; onUpdate: (bar: RankingBarConfig, message: string) => void; onDelete: () => void }) {
  const { confirm, dialog } = useConfirm();
  const [name, setName] = useState(bar.name);
  const [image, setImage] = useState<File | null>(null);
  const imageUrl = useFileUrl(image);
  const preview = imageUrl ? { staticUrl: imageUrl, animatedUrl: null } : bar;
  const action = useAction(async (kind: 'delete' | 'assets' | 'toggle' | 'name') => {
    const base = `/staff/ranking-bars/${bar.id}`;
    if (kind === 'delete') {
      if (!(await confirm({ title: '刪除排名條', confirmLabel: '刪除這個排名條', body: `「${bar.name}」刪除後無法復原，已發給會員的這個排名條和配戴設定會一併移除。只想暫時不給用的話，請改用「停用」。` }))) return;
      await del(base);
      onDelete();
      return;
    }
    let result: RankingBarConfig;
    if (kind === 'assets') {
      if (!image) throw new Error('請先選擇排名條圖片');
      if (image.size > 2 * 1024 * 1024) throw new Error('圖片不可超過 2MB');
      const body = new FormData();
      body.append('image', image);
      result = await put<RankingBarConfig>(`${base}/assets`, body);
    } else if (kind === 'name') {
      result = await patch<RankingBarConfig>(base, { name: name.trim() });
    } else {
      result = await patch<RankingBarConfig>(base, { enabled: !bar.enabled });
    }
    onUpdate(result, kind === 'name' ? '姓名條名稱已更新' : kind === 'assets' ? '圖片已更新' : result.enabled ? '排名條已啟用' : '排名條已停用');
  });
  return (
    <form className={frameStyles.editor} onSubmit={(event) => { event.preventDefault(); void action.run('assets'); }}>
      <Preview bar={preview} />
      <p className="field-hint">預覽不受啟用狀態影響。實際排名列會保持名字、頭像與分數在圖片上方。</p>
      <fieldset disabled={action.pending} className={frameStyles.fields}>
        <label className="field">
          <span className="field-label">姓名條名稱</span>
          <input className="input" value={name} maxLength={40} onChange={(event) => setName(event.target.value)} />
        </label>
        <div><button className="btn" type="button" disabled={!name.trim() || name.trim() === bar.name} onClick={() => void action.run('name')}>儲存名稱</button></div>
        <label className="field">
          <span className="field-label">更換排名條圖片</span>
          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(event) => setImage(event.target.files?.[0] ?? null)} />
        </label>
        <p className="field-hint">橫向 PNG、JPG、WebP 或 GIF，寬度要大於高度，檔案不超過 2MB，建議 3:1（例如 1200×400）。超過 2400×480 會自動等比例縮小。GIF 會保留動畫，系統會自動產生減少動態效果時使用的靜態圖。</p>
        <div className={frameStyles.actions}>
          <button className="btn" type="submit" disabled={!image}>{action.pending ? '處理中…' : '儲存圖片'}</button>
          <button className="btn" type="button" onClick={() => void action.run('toggle')}>{bar.enabled ? '停用排名條' : '啟用排名條'}</button>
        <button className="btn btn-outline" type="button" onClick={() => void action.run('delete')}>刪除排名條</button>
        </div>
      </fieldset>
      <p className="field-hint">停用後暫時無法配戴，已發送資格仍保留。已配戴者的排名列會暫時恢復原本樣子。</p>
      {action.error && <ErrorNote message={action.error} />}
      {dialog}
    </form>
  );
}

function TeamBarEditor({ bar, onUpdate }: { bar: TeamRankingBarConfig; onUpdate: (bar: TeamRankingBarConfig, message: string) => void }) {
  const [image, setImage] = useState<File | null>(null);
  const imageUrl = useFileUrl(image);
  const preview = imageUrl ? { staticUrl: imageUrl, animatedUrl: null } : bar;
  const action = useAction(async (kind: 'assets' | 'toggle' | 'reset') => {
    const base = `/staff/team-ranking-bars/${bar.rank}`;
    let result: TeamRankingBarConfig;
    if (kind === 'assets') {
      if (!image) throw new Error('請先選擇姓名條圖片');
      if (image.size > 2 * 1024 * 1024) throw new Error('圖片不可超過 2MB');
      const body = new FormData();
      body.append('image', image);
      result = await put<TeamRankingBarConfig>(`${base}/assets`, body);
    } else if (kind === 'reset') {
      result = await del<TeamRankingBarConfig>(`${base}/assets`);
    } else {
      result = await patch<TeamRankingBarConfig>(base, { enabled: !bar.enabled });
    }
    onUpdate(result, kind === 'assets' ? '圖片已更新' : kind === 'reset' ? '已還原內建圖片' : result.enabled ? '姓名條已啟用' : '姓名條已停用');
  });
  return (
    <form className={frameStyles.editor} onSubmit={(event) => { event.preventDefault(); void action.run('assets'); }}>
      <Preview bar={preview} rank={bar.rank} name="星際戰隊" sub="5 位隊員得分" />
      <p className="field-hint">預覽不受啟用狀態影響。實際排名列會保持戰隊名稱、隊徽與分數在圖片上方。</p>
      <fieldset disabled={action.pending} className={frameStyles.fields}>
        <label className="field">
          <span className="field-label">更換姓名條圖片</span>
          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(event) => setImage(event.target.files?.[0] ?? null)} />
        </label>
        <p className="field-hint">橫向 PNG、JPG、WebP 或 GIF，寬度要大於高度，檔案不超過 2MB，建議 3:1（例如 1200×400）。超過 2400×480 會自動等比例縮小。GIF 會保留動畫，系統會自動產生減少動態效果時使用的靜態圖。</p>
        <div className={frameStyles.actions}>
          <button className="btn" type="submit" disabled={!image}>{action.pending ? '處理中…' : '儲存圖片'}</button>
          <button className="btn" type="button" onClick={() => void action.run('toggle')}>{bar.enabled ? '停用姓名條' : '啟用姓名條'}</button>
          <button className="btn btn-outline btn-small" type="button" disabled={!bar.custom} onClick={() => void action.run('reset')}>還原內建圖片</button>
        </div>
      </fieldset>
      <p className="field-hint">停用後戰隊排行第 {bar.rank} 名改回一般樣式。還原圖片不會改變啟用狀態。</p>
      {action.error && <ErrorNote message={action.error} />}
    </form>
  );
}

function TeamBars({ onNotice }: { onNotice: (message: string) => void }) {
  const resource = useResource<TeamRankingBarConfig[]>('/staff/team-ranking-bars');
  const [selected, setSelected] = useState<number | null>(null);
  return (
    <section className="section">
      <h2 className="section-title">戰隊前三名姓名條</h2>
      <p className="muted">戰隊排行第 1～3 名自動套用，不需要發送。賽季結束後，系統會把當季的姓名條複製成個人姓名條，自動發給季末仍在前三名戰隊的隊員（停用中的名次不發），發出的姓名條在「賽季姓名條」頁籤管理。發放完成後再換下一季的新圖即可。</p>
      {!resource.data ? (resource.error ? <ErrorNote message={resource.error} onRetry={resource.reload} /> : <Loading />) : (
        <ul className={frameStyles.list}>{resource.data.map((bar) => <li key={bar.rank} className={frameStyles.item}>
          <button type="button" className={frameStyles.row} aria-expanded={selected === bar.rank} aria-controls={`team-bar-editor-${bar.rank}`} onClick={() => { setSelected(selected === bar.rank ? null : bar.rank); onNotice(''); }}>
            <img className={styles.thumb} src={bar.staticUrl} alt="" />
            <span className={frameStyles.name}>{bar.name}<small>戰隊第 {bar.rank} 名</small></span>
            <span className={`${frameStyles.status} ${styles.status}`}>{bar.enabled ? '啟用中' : '已停用'}<small>{bar.custom ? '自訂圖片' : '內建圖片'}</small></span>
            <span>{selected === bar.rank ? '收合' : '編輯'}</span>
          </button>
          <div id={`team-bar-editor-${bar.rank}`} hidden={selected !== bar.rank}>
            {selected === bar.rank && <TeamBarEditor key={`${bar.rank}-${bar.updatedAt}`} bar={bar} onUpdate={(next, message) => {
              resource.setData(resource.data!.map((row) => row.rank === next.rank ? next : row));
              onNotice(`${next.name}：${message}`);
            }} />}
          </div>
        </li>)}</ul>
      )}
    </section>
  );
}

export function RankingBars() {
  const resource = useResource<RankingBarConfig[]>('/staff/ranking-bars');
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false);
  if (!resource.data) return resource.error ? <ErrorNote message={resource.error} onRetry={resource.reload} /> : <Loading />;
  const onUpdate = (bar: RankingBarConfig, message: string) => {
    resource.setData(resource.data!.some((row) => row.id === bar.id) ? resource.data!.map((row) => row.id === bar.id ? bar : row) : [bar, ...resource.data!]);
    setNotice(message);
  };
  // 賽季結束自動發放的姓名條放在「賽季姓名條」頁籤
  const bars = resource.data.filter((bar) => !bar.seasonAward);
  return (
    <>
      <p className="page-lede">上傳排名條圖片，發送給指定會員。會員配戴後，個人排名的整列會鋪上這張效果。</p>
      <RankingBarPrompt />
      <p role="status" className={notice ? 'notice' : undefined}>{notice}</p>
      <div className={frameStyles.actions}><button className="btn" type="button" onClick={() => setCreating(!creating)}>{creating ? '取消新增' : '新增排名條'}</button></div>
      {creating && <CreateBar onCreated={(bar) => { onUpdate(bar, '已建立，請選擇會員發送'); setCreating(false); setSelected(bar.id); }} />}
      <section className="section">
        <h2 className="section-title">排名條</h2>
        {!bars.length && <p className="muted">尚未建立排名條。</p>}
        <ul className={frameStyles.list}>{bars.map((bar) => <li key={bar.id} className={frameStyles.item}>
          <button type="button" className={frameStyles.row} aria-expanded={selected === bar.id} aria-controls={`bar-editor-${bar.id}`} onClick={() => { setSelected(selected === bar.id ? null : bar.id); setNotice(''); }}>
            <img className={styles.thumb} src={bar.staticUrl} alt="" />
            <strong>{bar.name}</strong>
            <span className={`${frameStyles.status} ${styles.status}`}>{bar.enabled ? '啟用中' : '已停用'}</span>
            <span>{selected === bar.id ? '收合' : '編輯'}</span>
          </button>
          <div id={`bar-editor-${bar.id}`} hidden={selected !== bar.id}>
            {selected === bar.id && <>
              <Editor key={`${bar.id}-${bar.updatedAt}`} bar={bar} onUpdate={onUpdate} onDelete={() => {
                resource.setData(resource.data!.filter((row) => row.id !== bar.id));
                setSelected(null);
                setNotice('排名條已刪除');
              }} />
              <RankingBarRecipients bar={bar} />
            </>}
          </div>
        </li>)}</ul>
      </section>
      <TeamBars onNotice={setNotice} />
    </>
  );
}

const PLACE: Record<1 | 2 | 3, string> = { 1: '冠軍', 2: '亞軍', 3: '季軍' };

/** 賽季結束後自動發給前三名戰隊隊員的姓名條，依賽季分組，和一般排名條分開以免誤改 */
export function SeasonRankingBars() {
  const { config } = useApp();
  const resource = useResource<RankingBarConfig[]>('/staff/ranking-bars');
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  if (!resource.data) return resource.error ? <ErrorNote message={resource.error} onRetry={resource.reload} /> : <Loading />;
  const awarded = resource.data.filter((bar) => bar.seasonAward);
  // 賽季設定已依開始時間由新到舊排序；已刪除的賽季放最後
  const order = (seasonId: number | null) => {
    const index = config.seasons.findIndex((season) => season.id === seasonId);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  const groups = new Map<number | null, RankingBarConfig[]>();
  for (const bar of [...awarded].sort((a, b) => order(a.seasonAward!.seasonId) - order(b.seasonAward!.seasonId) || a.seasonAward!.rank - b.seasonAward!.rank)) {
    const key = bar.seasonAward!.seasonId;
    groups.set(key, [...(groups.get(key) ?? []), bar]);
  }
  const seasonName = (seasonId: number | null) => config.seasons.find((season) => season.id === seasonId)?.name ?? '已刪除的賽季';
  const replace = (bar: RankingBarConfig, message: string) => {
    resource.setData(resource.data!.map((row) => row.id === bar.id ? bar : row));
    setNotice(`${bar.name}：${message}`);
  };
  return (
    <>
      <p className="page-lede">賽季結束後，系統自動把當季的戰隊前三名姓名條發給季末仍在該戰隊的隊員。這裡的修改會影響所有已取得的隊員；下一季的新圖請到「排名條」頁籤的戰隊前三名姓名條更換。</p>
      <p role="status" className={notice ? 'notice' : undefined}>{notice}</p>
      {!awarded.length && <p className="muted">還沒有賽季發放過戰隊姓名條。</p>}
      {[...groups.entries()].map(([seasonId, bars]) => (
        <section className="section" key={seasonId ?? 'deleted'}>
          <h2 className="section-title">{seasonName(seasonId)}</h2>
          <ul className={frameStyles.list}>{bars.map((bar) => <li key={bar.id} className={frameStyles.item}>
            <button type="button" className={frameStyles.row} aria-expanded={selected === bar.id} aria-controls={`season-bar-editor-${bar.id}`} onClick={() => { setSelected(selected === bar.id ? null : bar.id); setNotice(''); }}>
              <img className={styles.thumb} src={bar.staticUrl} alt="" />
              <span className={frameStyles.name}>{bar.name}<small>戰隊{PLACE[bar.seasonAward!.rank]}</small></span>
              <span className={`${frameStyles.status} ${styles.status}`}>{bar.enabled ? '啟用中' : '已停用'}</span>
              <span>{selected === bar.id ? '收合' : '編輯'}</span>
            </button>
            <div id={`season-bar-editor-${bar.id}`} hidden={selected !== bar.id}>
              {selected === bar.id && <>
                <Editor key={`${bar.id}-${bar.updatedAt}`} bar={bar} onUpdate={replace} onDelete={() => {
                  resource.setData(resource.data!.filter((row) => row.id !== bar.id));
                  setSelected(null);
                  setNotice('姓名條已刪除');
                }} />
                <RankingBarRecipients bar={bar} />
              </>}
            </div>
          </li>)}</ul>
        </section>
      ))}
    </>
  );
}
