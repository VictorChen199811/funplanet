import { DECORATION_ORIGIN_LIMIT, type DecorationOrigin, type DecorationOrigins } from '@funplanet/shared';
import { and, asc, desc, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import { db } from '../db/client.js';
import { avatarFrames, customTitles, events, productCategories, products, rankingBars, seasons } from '../db/schema.js';
import { currentSeason } from './config.js';
import { resolveTitles } from './titles.js';

const PLACE = { 1: '冠軍', 2: '亞軍', 3: '季軍' } as const;

type Uploaded = 'frame' | 'customTitle' | 'bar';
const PRODUCT_COLUMN = { frame: products.avatarFrameId, customTitle: products.customTitleId, bar: products.rankingBarId } as const;
const EVENT_COLUMN = { frame: events.avatarFrameId, customTitle: events.customTitleId, bar: events.rankingBarId } as const;
const NAME_TABLE = { frame: avatarFrames, customTitle: customTitles, bar: rankingBars } as const;

/** 把 "frame:abc" 這類鍵拆開；不認得的鍵略過 */
function parseKey(key: string): { kind: Uploaded | 'title' | 'teamFrame'; id: string } | null {
  const at = key.indexOf(':');
  if (at <= 0) return null;
  const kind = key.slice(0, at);
  const id = key.slice(at + 1);
  if (!id || id.length > 100) return null;
  if (kind === 'frame' || kind === 'customTitle' || kind === 'bar' || kind === 'title' || kind === 'teamFrame') return { kind, id };
  return null;
}

/** 後台上傳的裝飾：商城有賣 → 商品；賽季戰隊獎勵 → 賽季名次；賽事參賽獎勵 → 賽事；其他 → 限定 */
async function uploadedOrigins(kind: Uploaded, ids: string[], out: DecorationOrigins) {
  if (ids.length === 0) return;
  const table = NAME_TABLE[kind];
  const names = new Map((await db.select({ id: table.id, name: table.name }).from(table).where(inArray(table.id, ids))).map((row) => [row.id, row.name]));
  const name = (id: string) => names.get(id) ?? null;
  const column = PRODUCT_COLUMN[kind];
  const listed = await db
    .select({ id: products.id, ref: column, cost: products.cost })
    .from(products)
    .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
    .where(and(inArray(column, ids), eq(products.active, true), eq(products.voucherOnly, false), eq(productCategories.enabled, true)))
    .orderBy(asc(productCategories.sort), asc(products.sort), asc(products.id));
  for (const row of listed) {
    const key = `${kind}:${row.ref}`;
    out[key] ??= { kind: 'shop', name: name(row.ref!), label: `${row.cost.toLocaleString('zh-TW')}\u00a0點`, href: `/shop?product=${row.id}` };
  }
  let rest = ids.filter((id) => !out[`${kind}:${id}`]);

  if (kind === 'bar' && rest.length) {
    const awarded = await db
      .select({ id: rankingBars.id, rank: rankingBars.teamRank, season: seasons.name })
      .from(rankingBars)
      .leftJoin(seasons, eq(rankingBars.seasonId, seasons.id))
      .where(and(inArray(rankingBars.id, rest), isNotNull(rankingBars.teamRank)));
    for (const row of awarded) {
      const place = PLACE[row.rank as 1 | 2 | 3];
      if (!place) continue;
      out[`bar:${row.id}`] = { kind: 'season', name: name(row.id), label: `${row.season ?? '賽季'} 戰隊${place}獎勵`, href: '/teams' };
    }
    rest = rest.filter((id) => !out[`bar:${id}`]);
  }

  if (rest.length) {
    const eventColumn = EVENT_COLUMN[kind];
    const rewards = await db
      .select({ id: events.id, name: events.name, ref: eventColumn })
      .from(events)
      .where(and(inArray(eventColumn, rest), ne(events.state, 'draft')))
      .orderBy(desc(events.startsAt));
    for (const row of rewards) {
      out[`${kind}:${row.ref}`] ??= { kind: 'event', name: name(row.ref!), label: `參加《${row.name}》獲得`, href: `/events/${row.id}` };
    }
  }
  for (const id of ids) out[`${kind}:${id}`] ??= { kind: 'limited', name: name(id), label: '目前沒有其他取得方式', href: null };
}

export async function decorationOrigins(keys: string[]): Promise<DecorationOrigins> {
  const out: DecorationOrigins = {};
  const byKind: Record<Uploaded, string[]> = { frame: [], customTitle: [], bar: [] };
  let teamRanks: string[] = [];
  const titleIds = [...new Set(keys)].slice(0, DECORATION_ORIGIN_LIMIT).map(parseKey).filter((p) => p?.kind === 'title').map((p) => p!.id);
  const titleDefs = await resolveTitles(titleIds);
  for (const key of [...new Set(keys)].slice(0, DECORATION_ORIGIN_LIMIT)) {
    const parsed = parseKey(key);
    if (!parsed) continue;
    if (parsed.kind === 'title') {
      // 成就稱號與成就頭像框：解鎖條件
      const def = titleDefs.get(parsed.id);
      if (def) out[key] = { kind: 'achievement', name: def.name, label: def.description, href: '/titles' };
    } else if (parsed.kind === 'teamFrame') {
      teamRanks.push(parsed.id);
    } else {
      byKind[parsed.kind].push(parsed.id);
    }
  }
  teamRanks = teamRanks.filter((rank) => rank === '1' || rank === '2' || rank === '3');
  if (teamRanks.length) {
    // 戰隊頭像框依目前賽季的戰隊名次套用
    const season = await currentSeason();
    for (const rank of teamRanks) {
      const place = PLACE[Number(rank) as 1 | 2 | 3];
      out[`teamFrame:${rank}`] = { kind: 'team', name: `戰隊${place}頭像框`, label: `所屬戰隊在${season?.name ?? '本賽季'}排名${place}`, href: '/teams' };
    }
  }
  await Promise.all((Object.keys(byKind) as Uploaded[]).map((kind) => uploadedOrigins(kind, byKind[kind], out)));
  return out;
}
