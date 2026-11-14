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
    setNotice(player ? `已設定 ${player.displayName} 為第 0 名` : '已取消第 0 名，恢復積分排名');
  });

  return <fieldset className="form-grid">
    <legend className="field-label">第 0 名玩家</legend>
    <p className="field-hint">此賽季可指定一位玩家置頂顯示第 0 名，即使尚無積分也會顯示。只改變顯示位置與名次，其他玩家保留原始名次，季後賽資格仍依實際積分排名計算。此設定獨立儲存。</p>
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
      {setting.data?.player && <button type="button" className="btn-link" disabled={save.pending} onClick={() => void save.run(null)}>取消第 0 名</button>}
    </div>
    {query && results.loading && <Loading />}
    {query && results.error && <ErrorNote message={results.error} onRetry={results.reload} />}
    {query && !results.loading && !results.error && results.data && <>
      <p className="field-hint">{results.data.length ? '最多顯示 40 位，按下指定後立即儲存。' : '找不到符合的玩家。'}</p>
      <ul>{results.data.map((player) => <li key={player.id} className="cluster">
        <span>{player.displayName}（{player.memberNo}）</span>
        <button type="button" className="btn-link" disabled={save.pending || !setting.data || player.id === setting.data.player?.id}
          onClick={() => void save.run(player)}>{player.id === setting.data?.player?.id ? '目前第 0 名' : '指定為第 0 名'}</button>
      </li>)}</ul>
    </>}
    {save.error && <ErrorNote message={save.error} />}
    <p role="status">{notice}</p>
  </fieldset>;
}
