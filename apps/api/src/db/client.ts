import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../env.js';
import * as schema from './schema.js';

const ssl = /render\.com|sslmode=require/i.test(env.databaseUrl) ? { rejectUnauthorized: false } : undefined;

export const pool = new pg.Pool({ connectionString: env.databaseUrl, max: 5, ssl });

export const db = drizzle(pool, { schema });

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type Executor = Db | Tx;
