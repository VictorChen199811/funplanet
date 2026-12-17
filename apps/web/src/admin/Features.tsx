import { FEATURE_HINTS, FEATURE_KEYS, FEATURE_LABELS, GAME_LABELS, GAMES, type FeatureKey, type FeatureSettings as FeatureState, type Game } from '@funplanet/shared';
import { ErrorNote, Loading } from '../components/marks';
import { patch } from '../lib/api';
import { useApp } from '../lib/app';
import { useAction, useResource } from '../lib/hooks';

/** 儀表板上的功能開關：只有 admin 帳號看得到，切換後立即生效 */
export function FeatureSettings() {
  const { reloadConfig } = useApp();
  const flags = useResource<FeatureState>('/staff/features');
  const toggle = useAction((key: FeatureKey, enabled: boolean) => patch<FeatureState>('/staff/features', { key, enabled }));
  const toggleGame = useAction((game: Game, visible: boolean) => patch<FeatureState>('/staff/features/games', { game, visible }));
  const hidden = flags.data?.hiddenGames ?? [];
  const shownCount = GAMES.length - hidden.length;

  if (flags.loading && !flags.data) return <Loading label="正在載入功能開關" />;
  if (flags.error && !flags.data) return <ErrorNote message={flags.error} onRetry={flags.reload} />;

  return (
    <section className="section" aria-labelledby="feature-flags">
      <h2 id="feature-flags" className="section-title">
        功能開關
      </h2>
      <p className="muted">勾選後立即開放；已開著頁面的選手重新整理後才會看到變化。</p>
      <div className="stack">
        {FEATURE_KEYS.map((key) => (
          <div key={key} className="field">
            <label className="check">
              <input
                type="checkbox"
                checked={flags.data?.[key] ?? false}
                disabled={toggle.pending}
                onChange={async (event) => {
                  const next = await toggle.run(key, event.target.checked);
                  if (next) {
                    flags.setData(next);
                    await reloadConfig();
                  }
                }}
              />
              開放{FEATURE_LABELS[key]}
            </label>
            <span className="field-hint">{FEATURE_HINTS[key]}</span>
          </div>
        ))}
        {toggle.error && <ErrorNote message={toggle.error} />}
      </div>

      <h3 id="game-visibility" className="section-title" style={{ marginTop: 'var(--space-6)' }}>
        前台顯示的遊戲
      </h3>
      <p className="muted">取消勾選的遊戲不會出現在前台的賽事列表與排行榜頁籤；後台照常可以建立、管理這種賽事，賽事網址也還能直接開啟。至少要留一種遊戲。</p>
      <div className="stack" role="group" aria-labelledby="game-visibility">
        {GAMES.map((game) => {
          const visible = !hidden.includes(game);
          return (
            <label key={game} className="check">
              <input
                type="checkbox"
                checked={visible}
                disabled={toggleGame.pending || (visible && shownCount <= 1)}
                onChange={async (event) => {
                  const next = await toggleGame.run(game, event.target.checked);
                  if (next) {
                    flags.setData(next);
                    await reloadConfig();
                  }
                }}
              />
              在前台顯示{GAME_LABELS[game]}
            </label>
          );
        })}
        {toggleGame.error && <ErrorNote message={toggleGame.error} />}
      </div>
    </section>
  );
}
