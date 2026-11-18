import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../env.js';
import * as schema from './schema.js';

const ssl = /render\.com|sslmode=require/i.test(env.databaseUrl) ? { rejectUnauthorized: false } : undefined;

// 0.1 CPU 的資料庫壓測：5 條最快，開到 10、20 條反而互搶 CPU、尖峰更慢。升級資料庫後再調 DB_POOL_MAX
export const pool = new pg.Pool({ connectionString: env.databaseUrl, max: env.dbPoolMax, ssl });

export const db = drizzle(pool, { schema });

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type Executor = Db | Tx;
