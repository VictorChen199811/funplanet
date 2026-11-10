import { sql } from 'drizzle-orm';
import { hashPassword, initialPassword } from '../auth/crypto.js';
import { db } from './client.js';
import { staffAccounts, venues } from './schema.js';

const USERNAME = /^[a-z0-9._-]{3,30}$/;

export type BaselineResult = {
  venueCreated: boolean;
  adminCreated: boolean;
  adminUsername: string | null;
  /** 只有這次新建、且不是由環境變數指定時才有值，供啟動日誌印出一次 */
  initialPassword: string | null;
  note: string | null;
};

/** 正式環境的空資料庫：建立唯一場地，以及第一個必須改密碼的管理員。已有資料則不動。 */
export async function ensureProductionBaseline(input: {
  venueName: string;
  adminUsername: string;
  adminPassword: string;
}): Promise<BaselineResult> {
  const result: BaselineResult = {
    venueCreated: false,
    adminCreated: false,
    adminUsername: null,
    initialPassword: null,
    note: null,
  };

  const [{ count: venueCount }] = (await db.execute<{ count: number }>(sql`select count(*)::int as count from venues`)).rows as [
    { count: number },
  ];
  if (venueCount === 0) {
    const name = input.venueName.trim();
    await db.insert(venues).values({ id: 'home', name: name.length >= 1 && name.length <= 20 ? name : 'FUNPLANET', address: '', sort: 1 });
    result.venueCreated = true;
  }

  const [{ count: staffCount }] = (await db.execute<{ count: number }>(sql`select count(*)::int as count from staff_accounts`)).rows as [
    { count: number },
  ];
  if (staffCount > 0) return result;

  const username = input.adminUsername.trim();
  if (!USERNAME.test(username)) {
    result.note = 'INITIAL_ADMIN_USERNAME 格式不正確，尚未建立管理員。請改成 3–30 碼小寫英數後重新部署。';
    return result;
  }

  const provided = input.adminPassword;
  let password: string;
  let generated = false;
  if (provided) {
    if (provided.length < 10 || provided.length > 200) {
      result.note = 'INITIAL_ADMIN_PASSWORD 需要 10–200 個字元，尚未建立管理員。請修正後重新部署。';
      return result;
    }
    password = provided;
  } else {
    password = initialPassword();
    generated = true;
  }

  await db.insert(staffAccounts).values({
    username,
    displayName: '站長',
    role: 'admin',
    passwordHash: await hashPassword(password),
    mustChangePassword: true,
  });
  result.adminCreated = true;
  result.adminUsername = username;
  result.initialPassword = generated ? password : null;
  return result;
}
