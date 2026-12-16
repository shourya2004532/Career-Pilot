import type { CookieOptions, Response } from 'express';
import type { Env } from '../common/env.js';
import type { TokenPair } from './auth.service.js';

export const ACCESS_COOKIE = 'cp_access';
export const REFRESH_COOKIE = 'cp_refresh';
const REFRESH_PATH = '/api/auth';

const base = (env: Env): CookieOptions => ({
  httpOnly: true,
  // SameSite=None is refused by browsers without Secure.
  secure: env.NODE_ENV === 'production' || env.COOKIE_SAMESITE === 'none',
  sameSite: env.COOKIE_SAMESITE,
});

export function setAuthCookies(res: Response, env: Env, tokens: TokenPair): void {
  res.cookie(ACCESS_COOKIE, tokens.accessToken, { ...base(env), path: '/api', maxAge: env.ACCESS_TOKEN_TTL_MINUTES * 60_000 });
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, { ...base(env), path: REFRESH_PATH, maxAge: env.REFRESH_TOKEN_TTL_DAYS * 86_400_000 });
}

export function clearAuthCookies(res: Response, env: Env): void {
  res.clearCookie(ACCESS_COOKIE, { ...base(env), path: '/api' });
  res.clearCookie(REFRESH_COOKIE, { ...base(env), path: REFRESH_PATH });
}
