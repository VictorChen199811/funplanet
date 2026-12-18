import { FEATURE_LABELS, GAME_LABELS, GAMES, type FeatureFlags, type FeatureKey, type FeatureSettings, type Game, type BetLimits, canViewDashboard } from '@funplanet/shared';
import { db, type Executor } from '../db/client.js';
import { featureFlags } from '../db/schema.js';
import { badRequest, notFound } from '../http.js';
import { writeAudit } from './audit.js';

const AUDIT_ACTIONS: Record<FeatureKey, string> = {
  stampCard: 'stamp.feature',
  shopBundles: 'product.bundles.feature',
  display: 'event.display.feature',
  betting: 'event.betting.feature',
};

async function readRow(ex: Executor) {
  const [row] = await ex.select().from(featureFlags).limit(1);
  return row;
}

/** 目前的功能開關；還沒有設定列時全部視為關閉 */
export async function readFeatures(ex: Executor = db): Promise<FeatureFlags> {
  const row = await readRow(ex);
  return { stampCard: row?.stampCard ?? false, shopBundles: row?.shopBundles ?? false, display: row?.display ?? false, betting: row?.betting ?? false };
}

/** 後台關掉、前台不顯示的遊戲；照 GAMES 的順序，略過已經不存在的遊戲 */
export async function readHiddenGames(ex: Executor = db): Promise<Game[]> {
  const row = await readRow(ex);
  return GAMES.filter((g) => row?.hiddenGames.includes(g));
}

export async function readBetLimits(ex: Executor = db): Promise<BetLimits> {
  const row = await readRow(ex);
  return { betMatchLimit: row?.betMatchLimit ?? 50, betDailyLimit: row?.betDailyLimit ?? 200 };
}

/** 修改下注上限；已經送出的下注不受影響 */
export async function setBetLimits(staffId: number, limits: BetLimits): Promise<FeatureSettings> {
  if (limits.betDailyLimit < limits.betMatchLimit) throw badRequest('每日上限不能低於每場上限');
  return db.transaction(async (tx) => {
    const before = await readBetLimits(tx);
    await tx
      .insert(featureFlags)
      .values({ id: 1, ...limits, updatedAt: new Date() })
      .onConflictDoUpdate({ target: featureFlags.id, set: { ...limits, updatedAt: new Date() } });
    if (before.betMatchLimit !== limits.betMatchLimit || before.betDailyLimit !== limits.betDailyLimit) {
      await writeAudit(tx, {
        staffId,
        action: 'event.betting.limits',
        entityType: 'feature',
        entityId: 'betting',
        summary: `猜誰贏投入上限：每場 ${before.betMatchLimit} → ${limits.betMatchLimit} 點，每日 ${before.betDailyLimit} → ${limits.betDailyLimit} 點`,
        payload: { before, after: limits },
      });
    }
    return readFeatureSettings(tx);
  });
}

/** 功能開關頁的完整設定 */
export async function readFeatureSettings(ex: Executor = db): Promise<FeatureSettings> {
  const [features, hiddenGames, limits] = await Promise.all([readFeatures(ex), readHiddenGames(ex), readBetLimits(ex)]);
  return { ...features, hiddenGames, ...limits };
}

export async function featureEnabled(key: FeatureKey, ex: Executor = db) {
  return (await readFeatures(ex))[key];
}

/** 功能關閉時當作不存在 */
export async function requireFeature(key: FeatureKey, ex: Executor = db) {
  if (!(await featureEnabled(key, ex))) throw notFound(`${FEATURE_LABELS[key]}目前沒有開放`);
}

/** 判斷是不是站長只需要帳號名稱（和儀表板同一個判斷） */
type StaffWho = { username: string } | undefined;

/**
 * 後台用：站長不受功能開關限制，功能關閉時仍可在後台看到與設定（例如上線前先布置）；
 * 其他帳號（包含其他管理員）照開關。前台會員與投屏電視仍只看開關本身。
 * 站長以其他身分檢視後台時，傳進來的是被檢視的帳號，所以也照開關。
 */
export async function featureEnabledFor(key: FeatureKey, staff: StaffWho, ex: Executor = db) {
  return (staff !== undefined && canViewDashboard(staff)) || featureEnabled(key, ex);
}

export async function requireFeatureFor(key: FeatureKey, staff: StaffWho, ex: Executor = db) {
  if (!(await featureEnabledFor(key, staff, ex))) throw notFound(`${FEATURE_LABELS[key]}目前沒有開放`);
}

export async function setFeature(staffId: number, key: FeatureKey, enabled: boolean): Promise<FeatureSettings> {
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
    return readFeatureSettings(tx);
  });
}

/** 切換某個遊戲在前台是否顯示；至少要留一個遊戲顯示 */
export async function setGameVisible(staffId: number, game: Game, visible: boolean): Promise<FeatureSettings> {
  return db.transaction(async (tx) => {
    const before = await readHiddenGames(tx);
    const hidden = GAMES.filter((g) => (g === game ? !visible : before.includes(g)));
    if (hidden.length === GAMES.length) throw badRequest('前台至少要顯示一種遊戲');
    await tx
      .insert(featureFlags)
      .values({ id: 1, hiddenGames: hidden, updatedAt: new Date() })
      .onConflictDoUpdate({ target: featureFlags.id, set: { hiddenGames: hidden, updatedAt: new Date() } });
    if (before.includes(game) === visible) {
      await writeAudit(tx, {
        staffId,
        action: 'event.game-visibility',
        entityType: 'feature',
        entityId: `game:${game}`,
        summary: `前台${visible ? '顯示' : '隱藏'}${GAME_LABELS[game]}`,
        payload: { game, visible },
      });
    }
    return readFeatureSettings(tx);
  });
}
