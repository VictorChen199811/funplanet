import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { avatarFrames, customTitles, events, productCategories, products, rankingBars, seasons, venues } from './db/schema.js';

const app = createApp();
const reset = sql`truncate products, product_categories, events, venues, ranking_bars, custom_titles, avatar_frames, seasons restart identity cascade`;

beforeAll(async () => {
  await runMigrations(db);
});
beforeEach(async () => {
  await db.execute(reset);
});
afterAll(async () => {
  await db.execute(reset);
  await pool.end();
});

const origins = async (keys: string[]) => (await request(app).get(`/api/dojo/decoration-origins?keys=${encodeURIComponent(keys.join(','))}`).expect(200)).body;

describe('裝飾出處', () => {
  it('商城有上架的連到商品；下架、兌換券限定或分類停用的不算', async () => {
    await db.insert(avatarFrames).values([
      { id: 'sold', name: '商城框', staticPath: 'a.png' },
      { id: 'hidden', name: '下架框', staticPath: 'b.png' },
      { id: 'voucher', name: '兌換券框', staticPath: 'c.png' },
      { id: 'off-category', name: '停用分類框', staticPath: 'd.png' },
    ]);
    const [open, closed] = await db.insert(productCategories).values([{ name: '裝飾' }, { name: '停用', enabled: false }]).returning();
    const [sold] = await db.insert(products).values([
      { name: '商城框', cost: 1200, avatarFrameId: 'sold', categoryId: open!.id, active: true },
      { name: '下架框', cost: 10, avatarFrameId: 'hidden', categoryId: open!.id, active: false },
      { name: '兌換券框', cost: 10, avatarFrameId: 'voucher', categoryId: open!.id, voucherOnly: true },
      { name: '停用分類框', cost: 10, avatarFrameId: 'off-category', categoryId: closed!.id, active: true },
    ]).returning();

    const body = await origins(['frame:sold', 'frame:hidden', 'frame:voucher', 'frame:off-category']);
    expect(body['frame:sold']).toEqual({ kind: 'shop', name: '商城框', label: '1,200\u00a0點', href: `/shop?product=${sold!.id}` });
    for (const id of ['hidden', 'voucher', 'off-category']) expect(body[`frame:${id}`]).toMatchObject({ kind: 'limited', href: null });
    expect(body['frame:voucher'].name).toBe('兌換券框');
  });

  it('買不到的依序判斷：賽季戰隊獎勵、賽事參賽獎勵（不含草稿）、限定', async () => {
    const [season] = await db.insert(seasons).values({ name: '星環賽季', startsAt: new Date('2026-01-01'), endsAt: new Date('2026-03-31') }).returning();
    await db.insert(rankingBars).values([
      { id: 'award', name: '戰隊冠軍背景版', staticPath: 'a.png', seasonId: season!.id, teamRank: 1 },
      { id: 'event-bar', name: '參賽背景版', staticPath: 'b.png' },
      { id: 'draft-bar', name: '草稿賽事背景版', staticPath: 'c.png' },
    ]);
    await db.insert(customTitles).values({ id: 'event-title', name: '參賽稱號', staticPath: 'd.png' });
    await db.insert(venues).values({ id: 'main', name: '道館' });
    const [older, newer] = await db.insert(events).values([
      { name: '春季盃', venueId: 'main', startsAt: new Date('2026-03-01'), state: 'finished', rankingBarId: 'event-bar' },
      { name: '夏季盃', venueId: 'main', startsAt: new Date('2026-07-01'), state: 'finished', customTitleId: 'event-title' },
      { name: '還沒公開', venueId: 'main', startsAt: new Date('2026-08-01'), state: 'draft', rankingBarId: 'draft-bar' },
    ]).returning();

    const body = await origins(['bar:award', 'bar:event-bar', 'bar:draft-bar', 'customTitle:event-title', 'bar:missing']);
    expect(body['bar:award']).toEqual({ kind: 'season', name: '戰隊冠軍背景版', label: '星環賽季 戰隊冠軍獎勵', href: '/teams' });
    expect(body['bar:event-bar']).toEqual({ kind: 'event', name: '參賽背景版', label: '參加《春季盃》獲得', href: `/events/${older!.id}` });
    expect(body['customTitle:event-title']).toEqual({ kind: 'event', name: '參賽稱號', label: '參加《夏季盃》獲得', href: `/events/${newer!.id}` });
    expect(body['bar:draft-bar'].kind).toBe('limited');
    expect(body['bar:missing']).toMatchObject({ kind: 'limited', name: null });
  });

  it('成就稱號顯示解鎖條件；戰隊框顯示目前賽季名次；不認得的鍵略過、超過上限拒絕', async () => {
    const now = Date.now();
    await db.insert(seasons).values({ name: '冬季賽季', startsAt: new Date(now - 86400000), endsAt: new Date(now + 86400000) });
    const body = await origins(['title:events-1', 'title:nope', 'teamFrame:2', 'teamFrame:9', 'bogus', 'what:ever']);
    expect(body['title:events-1']).toEqual({ kind: 'achievement', name: '初次著陸', label: '完成第 1 場有效賽事。', href: '/titles' });
    expect(body['teamFrame:2']).toEqual({ kind: 'team', name: '戰隊亞軍頭像框', label: '所屬戰隊在冬季賽季排名亞軍', href: '/teams' });
    expect(Object.keys(body).sort()).toEqual(['teamFrame:2', 'title:events-1']);

    const tooMany = Array.from({ length: 81 }, (_, i) => `frame:f${i}`).join(',');
    await request(app).get(`/api/dojo/decoration-origins?keys=${tooMany}`).expect(400);
  });
});
