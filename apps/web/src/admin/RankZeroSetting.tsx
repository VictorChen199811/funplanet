import { useState } from 'react';
import { ErrorNote, Loading } from '../components/marks';
import { put } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';

type Player = { id: number; displayName: string; memberNo: string };
type Setting = { player: Player | null };

export function RankZeroSetting({ seasonId }: { seasonId: number }) {
  const path = `/staff/seasons/${seasonId}/rank-zero`;
  const setting = useResource<Setting>(path);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState('');
  const results = useResource<Player[]>(query ? `/staff/players?q=${encodeURIComponent(query)}` : null);
  const save = useAction(async (player: Player | null) => {
    const next = await put<Setting>(path, { userId: player?.id ?? null });
    setting.setData(next);
    setNotice(player ? `已設定 ${player.displayName} 為展示選手` : '已取消特別展示');
  });

  return <fieldset className="form-grid">
    <legend className="field-label">指定展示選手</legend>
    <p className="field-hint">此賽季可指定一位選手，同時顯示於「特別展示」區及排行榜最前方的第 0 名，即使尚無積分也會顯示。保留實際積分，但不參與個人正式排名與個人晉級資格；其他選手重新計算名次。此設定獨立儲存。</p>
    {setting.loading && <Loading />}
    {setting.error && <ErrorNote message={setting.error} onRetry={setting.reload} />}
    {setting.data && <p>目前設定：{setting.data.player ? `${setting.data.player.displayName}（${setting.data.player.memberNo}）` : '未指定'}</p>}
    <div className="cluster">
      <label className="field">
        <span className="field-label">搜尋玩家</span>
        <input className="input" value={search} maxLength={40} placeholder="名稱或會員編號"
          onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); setQuery(search.trim()); }
          }} />
      </label>
      <button type="button" className="btn btn-outline btn-small" disabled={!search.trim()} onClick={() => setQuery(search.trim())}>搜尋</button>
      {setting.data?.player && <button type="button" className="btn btn-outline btn-small" disabled={save.pending} onClick={() => void save.run(null)}>取消特別展示</button>}
    </div>
    {query && results.loading && <Loading />}
    {query && results.error && <ErrorNote message={results.error} onRetry={results.reload} />}
    {query && !results.loading && !results.error && results.data && <>
      <p className="field-hint">{results.data.length ? '最多顯示 40 位，按下指定後立即儲存。' : '找不到符合的玩家。'}</p>
      <ul>{results.data.map((player) => <li key={player.id} className="cluster">
        <span>{player.displayName}（{player.memberNo}）</span>
        <button type="button" className="btn btn-outline btn-small" disabled={save.pending || !setting.data || player.id === setting.data.player?.id}
          onClick={() => void save.run(player)}>{player.id === setting.data?.player?.id ? '目前展示選手' : '指定為展示選手'}</button>
      </li>)}</ul>
    </>}
    {save.error && <ErrorNote message={save.error} />}
    <p role="status">{notice}</p>
  </fieldset>;
}
