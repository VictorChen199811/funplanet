import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { env } from '../env.js';

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function sign(value: string): string {
  return createHmac('sha256', env.secret).update(value).digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltText, keyText] = stored.split('$');
  if (scheme !== 'scrypt' || !saltText || !keyText) return false;
  const expected = Buffer.from(keyText, 'base64url');
  const actual = await scrypt(password, Buffer.from(saltText, 'base64url'), expected.length);
  return timingSafeEqual(actual, expected);
}

/** 好唸、不易混淆的初始密碼 */
export function initialPassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = randomBytes(12);
  let out = '';
  for (let i = 0; i < 12; i++) {
    out += alphabet[bytes[i]! % alphabet.length];
    if (i === 3 || i === 7) out += '-';
  }
  return out;
}

const CHECK_IN_PREFIX = 'FP1';

/** 報到碼只含會員 id 與簽章，掃碼時由伺服器驗證 */
export function checkInCode(userId: number): string {
  const body = `${CHECK_IN_PREFIX}.${userId}`;
  return `${body}.${sign(body).slice(0, 22)}`;
}

export function verifyCheckInCode(code: string): number | null {
  const [prefix, id, sig] = code.trim().split('.');
  if (prefix !== CHECK_IN_PREFIX || !id || !sig) return null;
  const userId = Number(id);
  if (!Number.isInteger(userId) || userId <= 0) return null;
  const expected = sign(`${CHECK_IN_PREFIX}.${userId}`).slice(0, 22);
  return safeEqual(sig, expected) ? userId : null;
}

const MISSION_PREFIX = 'FPM1';
const SINGLE_USE_PREFIX = 'FPM2';
const REDEMPTION_PREFIX = 'FPR1';

/** 任務 QR：簽章包含任務的 qr_secret，換掉 secret 後舊碼就驗不過 */
export function missionCode(missionId: number, qrSecret: string): string {
  return `${MISSION_PREFIX}.${missionId}.${sign(`${MISSION_PREFIX}.${missionId}.${qrSecret}`).slice(0, 22)}`;
}

/** 一次性任務 QR：每張有自己的 id，掃過或作廢由資料庫記錄 */
export function singleUseMissionCode(missionId: number, codeId: number): string {
  const body = `${SINGLE_USE_PREFIX}.${missionId}.${codeId}`;
  return `${body}.${sign(body).slice(0, 22)}`;
}

export type ParsedMissionCode = { missionId: number; code: string; codeId: null } | { missionId: number; code: string; codeId: number };

const positiveId = (value: string | undefined) => {
  const n = Number(value);
  return value && Number.isInteger(n) && n > 0 ? n : null;
};

/** 掃到的可能是整個網址（手機相機開啟）或只有代碼 */
export function parseMissionCode(raw: string): ParsedMissionCode | null {
  let code = raw.trim();
  if (/^https?:\/\//i.test(code)) {
    try {
      code = new URL(code).searchParams.get('c') ?? '';
    } catch {
      return null;
    }
  }
  const parts = code.split('.');
  if (parts[0] === SINGLE_USE_PREFIX && parts.length === 4) {
    const missionId = positiveId(parts[1]);
    const codeId = positiveId(parts[2]);
    if (!missionId || !codeId || !safeEqual(code, singleUseMissionCode(missionId, codeId))) return null;
    return { missionId, code, codeId };
  }
  const [prefix, id, sig, extra] = parts;
  if (prefix !== MISSION_PREFIX || !id || !sig || extra !== undefined) return null;
  const missionId = positiveId(id);
  if (!missionId) return null;
  return { missionId, code, codeId: null };
}

export function verifyMissionCode(code: string, missionId: number, qrSecret: string): boolean {
  return safeEqual(code, missionCode(missionId, qrSecret));
}

export function redemptionCode(redemptionId: number): string {
  const body = `${REDEMPTION_PREFIX}.${redemptionId}`;
  return `${body}.${sign(body).slice(0, 22)}`;
}

export function verifyRedemptionCode(code: string): number | null {
  const [prefix, id, sig] = code.trim().split('.');
  if (prefix !== REDEMPTION_PREFIX || !id || !sig) return null;
  const redemptionId = Number(id);
  if (!Number.isInteger(redemptionId) || redemptionId <= 0) return null;
  return safeEqual(code.trim(), redemptionCode(redemptionId)) ? redemptionId : null;
}
