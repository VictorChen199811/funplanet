import { FEATURE_LABELS, type FeatureFlags, type FeatureKey } from '@funplanet/shared';
import { db, type Executor } from '../db/client.js';
import { featureFlags } from '../db/schema.js';
import { notFound } from '../http.js';
import { writeAudit } from './audit.js';

const AUDIT_ACTIONS: Record<FeatureKey, string> = {
  stampCard: 'stamp.feature',
  shopBundles: 'product.bundles.feature',
};

/** 目前的功能開關；還沒有設定列時全部視為關閉 */
export async function readFeatures(ex: Executor = db): Promise<FeatureFlags> {
  const [row] = await ex.select().from(featureFlags).limit(1);
  return { stampCard: row?.stampCard ?? false, shopBundles: row?.shopBundles ?? false };
}

export async function featureEnabled(key: FeatureKey, ex: Executor = db) {
  return (await readFeatures(ex))[key];
}

/** 功能關閉時當作不存在 */
export async function requireFeature(key: FeatureKey, ex: Executor = db) {
  if (!(await featureEnabled(key, ex))) throw notFound(`${FEATURE_LABELS[key]}目前沒有開放`);
}

export async function setFeature(staffId: number, key: FeatureKey, enabled: boolean): Promise<FeatureFlags> {
  return db.transaction(async (tx) => {
    const before = await readFeatures(tx);
    const next = { ...before, [key]: enabled };
    await tx
      .insert(featureFlags)
      .values({ id: 1, ...next, updatedAt: new Date() })
      .onConflictDoUpdate({ target: featureFlags.id, set: { [key]: enabled, updatedAt: new Date() } });
    if (before[key] !== enabled) {
      await writeAudit(tx, {
        staffId,
        action: AUDIT_ACTIONS[key],
        entityType: 'feature',
        entityId: key,
        summary: `${enabled ? '開啟' : '關閉'}${FEATURE_LABELS[key]}`,
        payload: { enabled },
      });
    }
    return next;
  });
}
