import { db, pool } from './client.js';
import { runMigrations } from './migrations.js';

await runMigrations(db);
await pool.end();
console.log('資料庫已更新到最新版本');
