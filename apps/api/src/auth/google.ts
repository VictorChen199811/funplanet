import { env } from '../env.js';
import { badRequest } from '../http.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

export const redirectUri = () => `${env.publicUrl}/api/members/google/callback`;
/** 後台登入與綁定用的回呼；要另外加進 Google Cloud Console 的授權重新導向 URI */
export const staffRedirectUri = () => `${env.publicUrl}/api/staff/auth/google/callback`;

export function authorizationUrl(state: string, redirect = redirectUri()): string {
  const params = new URLSearchParams({
    client_id: env.googleClientId,
    redirect_uri: redirect,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return `${AUTH_URL}?${params}`;
}

export interface GoogleProfile {
  sub: string;
  email: string | null;
  name: string;
  picture: string | null;
}

export async function exchangeCode(code: string, redirect = redirectUri()): Promise<GoogleProfile> {
  const tokenRes = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.googleClientId,
      client_secret: env.googleClientSecret,
      redirect_uri: redirect,
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) throw badRequest('Google 登入失敗，請重新登入');
  const token = (await tokenRes.json()) as { access_token?: string };
  if (!token.access_token) throw badRequest('Google 登入失敗，請重新登入');

  const infoRes = await fetch(USERINFO_URL, { headers: { authorization: `Bearer ${token.access_token}` } });
  if (!infoRes.ok) throw badRequest('無法取得 Google 帳號資料，請重新登入');
  const info = (await infoRes.json()) as { sub: string; email?: string; name?: string; picture?: string };
  return {
    sub: info.sub,
    email: info.email ?? null,
    name: info.name?.trim() || 'FUNPLANET 選手',
    picture: info.picture ?? null,
  };
}
