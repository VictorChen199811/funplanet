import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifyPassword } from '../auth/crypto.js';
import { db, pool } from './client.js';
import { ensureProductionBaseline } from './bootstrap.js';
import { runMigrations } from './migrations.js';
import { staffAccounts, venues } from './schema.js';

beforeAll(async () => {
  await runMigrations(db);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await db.execute(
    sql`truncate site_notice, point_ledger, redemptions, products, missions, user_titles, audit_logs, team_point_adjustments, season_point_adjustments, notifications, push_subscriptions, scores, matches, entries, event_photos, events, sessions, oauth_accounts, users, teams, seasons, staff_accounts, venues restart identity cascade`,
  );
});

const input = { venueName: 'FUNPLANET', adminUsername: 'admin', adminPassword: '' };

describe('ensureProductionBaseline', () => {
  it('空庫會建立場地，並產生必須改密碼的管理員', async () => {
    const result = await ensureProductionBaseline(input);
    expect(result.venueCreated).toBe(true);
    expect(result.adminCreated).toBe(true);
    expect(result.adminUsername).toBe('admin');
    expect(result.initialPassword).toMatch(/^[a-z0-9]+-[a-z0-9]+-[a-z0-9]+$/);

    const [venue] = await db.select().from(venues);
    expect(venue).toMatchObject({ id: 'home', name: 'FUNPLANET' });
    const [admin] = await db.select().from(staffAccounts);
    expect(admin).toMatchObject({ username: 'admin', role: 'admin', mustChangePassword: true });
    expect(await verifyPassword(result.initialPassword!, admin!.passwordHash)).toBe(true);

    const again = await ensureProductionBaseline(input);
    expect(again).toMatchObject({ venueCreated: false, adminCreated: false, initialPassword: null, note: null });
  });

  it('有指定密碼時沿用，且不回傳密碼', async () => {
    const result = await ensureProductionBaseline({ ...input, adminPassword: 'chosen-password' });
    expect(result.initialPassword).toBeNull();
    const [admin] = await db.select().from(staffAccounts);
    expect(await verifyPassword('chosen-password', admin!.passwordHash)).toBe(true);
  });

  it('密碼太短時不建立管理員', async () => {
    const result = await ensureProductionBaseline({ ...input, adminPassword: 'short' });
    expect(result.adminCreated).toBe(false);
    expect(result.note).toContain('INITIAL_ADMIN_PASSWORD');
    expect(await db.select().from(staffAccounts)).toHaveLength(0);
    expect(await db.select().from(venues)).toHaveLength(1);
  });
});
