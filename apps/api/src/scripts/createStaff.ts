import { STAFF_ROLES, type StaffRole } from '@funplanet/shared';
import { eq } from 'drizzle-orm';
import { hashPassword, initialPassword } from '../auth/crypto.js';
import { db, pool } from '../db/client.js';
import { runMigrations } from '../db/migrations.js';
import { staffAccounts } from '../db/schema.js';

const [username, displayName = username, role = 'admin'] = process.argv.slice(2);
if (!username || !STAFF_ROLES.includes(role as StaffRole)) {
  console.error('用法：pnpm staff:create <帳號> [顯示名稱] [admin|staff|referee]');
  process.exit(1);
}

await runMigrations(db);
const password = initialPassword();
const [existing] = await db.select().from(staffAccounts).where(eq(staffAccounts.username, username));
if (existing) {
  await db
    .update(staffAccounts)
    .set({ passwordHash: await hashPassword(password), mustChangePassword: true, active: true })
    .where(eq(staffAccounts.id, existing.id));
  console.log(`已重設 ${username} 的密碼`);
} else {
  await db.insert(staffAccounts).values({ username, displayName: displayName!, role: role as StaffRole, passwordHash: await hashPassword(password) });
  console.log(`已建立 ${username}（${role}）`);
}
console.log(`初始密碼：${password}`);
console.log('第一次登入後需要設定新密碼。');
await pool.end();
