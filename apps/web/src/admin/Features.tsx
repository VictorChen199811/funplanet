import { FEATURE_HINTS, FEATURE_KEYS, FEATURE_LABELS, type FeatureFlags, type FeatureKey } from '@funplanet/shared';
import { ErrorNote, Loading } from '../components/marks';
import { patch } from '../lib/api';
import { useApp } from '../lib/app';
import { useAction, useResource } from '../lib/hooks';

/** 儀表板上的功能開關：只有 admin 帳號看得到，切換後立即生效 */
export function FeatureSettings() {
  const { reloadConfig } = useApp();
  const flags = useResource<FeatureFlags>('/staff/features');
  const toggle = useAction((key: FeatureKey, enabled: boolean) => patch<FeatureFlags>('/staff/features', { key, enabled }));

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
    </section>
  );
}
