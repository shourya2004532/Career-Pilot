import { z } from 'zod';
import path from 'node:path';

const bool = (fallback: boolean) =>
  z
    .enum(['true', 'false', ''])
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : v === 'true'));

const int = (fallback: number, min: number, max: number) =>
  z
    .union([z.literal(''), z.coerce.number().int().min(min).max(max)])
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : v));

const num = (fallback: number, min: number, max: number) =>
  z
    .union([z.literal(''), z.coerce.number().min(min).max(max)])
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : v));

const text = z
  .string()
  .optional()
  .transform((v) => v?.trim() ?? '');

const origins = z
  .string()
  .min(1, 'FRONTEND_URL is required')
  .transform((v) => v.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean))
  .pipe(z.array(z.url()).min(1));

/** Accepts hex, and base64 as Render generates it. */
export function decodeKey(value: string): Buffer | null {
  if (/^[0-9a-f]{64}$/i.test(value)) return Buffer.from(value, 'hex');
  const bytes = /^[A-Za-z0-9+/_-]{43}=?$/.test(value) ? Buffer.from(value, 'base64') : null;
  return bytes?.length === 32 ? bytes : null;
}

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: int(3000, 0, 65535),
    FRONTEND_URL: origins,
    BACKEND_URL: z.url(),
    DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'DATABASE_URL must be a PostgreSQL URL'),

    APP_MODE: z.enum(['single-user']).default('single-user'),
    ALLOW_REGISTRATION: bool(false),
    BOOTSTRAP_SECRET: text,

    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    TOKEN_ENCRYPTION_KEY: z
      .string()
      .refine((v) => decodeKey(v) !== null, 'TOKEN_ENCRYPTION_KEY must be 32 bytes, as 64 hexadecimal characters or as base64'),
    ACCESS_TOKEN_TTL_MINUTES: int(15, 1, 60),
    REFRESH_TOKEN_TTL_DAYS: int(30, 1, 90),
    COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('lax'),
    LOGIN_MAX_FAILURES: int(5, 1, 100),
    LOGIN_WINDOW_MINUTES: int(15, 1, 1440),
    TRUST_PROXY_HOPS: int(1, 0, 5),
    RATE_LIMIT_PER_MINUTE: int(300, 1, 100000),

    AICREDITS_API_KEY: text,
    AICREDITS_BASE_URL: z.url().default('https://api.aicredits.in/v1'),
    AICREDITS_MODEL: text,
    AICREDITS_API_MODE: z.enum(['auto', 'chat', 'responses']).default('auto'),
    AI_MONTHLY_BUDGET: num(200, 0, 1_000_000),
    AI_MAX_INPUT_TOKENS: int(4000, 500, 200_000),
    AI_MAX_OUTPUT_TOKENS: int(800, 100, 32_000),
    AI_MAX_RETRIES: int(2, 0, 5),
    AI_TIMEOUT_SECONDS: int(60, 5, 600),
    AI_COST_MULTIPLIER: num(1.1, 1, 5),

    UPLOAD_STORAGE_TYPE: z.enum(['local']).default('local'),
    UPLOAD_STORAGE_PATH: text,
    MAX_UPLOAD_MB: int(5, 1, 20),

    GOOGLE_CLIENT_ID: text,
    GOOGLE_CLIENT_SECRET: text,
    GOOGLE_REDIRECT_URI: text,

    ADZUNA_APP_ID: text,
    ADZUNA_APP_KEY: text,
    ADZUNA_COUNTRY: z.string().regex(/^[a-z]{2}$/).default('in'),

    WORKER_ENABLED: bool(true),
    WORKER_CONCURRENCY: int(2, 1, 10),
    SCHEDULER_ENABLED: bool(true),

    AUTOMATION_ENABLED: bool(false),
    MAX_BROWSER_CONCURRENCY: int(1, 1, 3),
    CHROMIUM_EXECUTABLE_PATH: text,

    // Test-only switches. Rejected outside NODE_ENV=test (see below).
    ALLOW_PRIVATE_NETWORK_TARGETS: bool(false),
    GOOGLE_API_BASE_URL: text,
  })
  .superRefine((env, ctx) => {
    const fail = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (env.ALLOW_REGISTRATION) {
      fail('ALLOW_REGISTRATION', 'Registration is not implemented. ALLOW_REGISTRATION must be false.');
    }
    if (env.JWT_SECRET === env.JWT_REFRESH_SECRET) {
      fail('JWT_REFRESH_SECRET', 'JWT_REFRESH_SECRET must differ from JWT_SECRET');
    }
    if (env.BOOTSTRAP_SECRET && env.BOOTSTRAP_SECRET.length < 32) {
      fail('BOOTSTRAP_SECRET', 'BOOTSTRAP_SECRET must be at least 32 characters, or empty');
    }
    if (env.NODE_ENV !== 'test') {
      if (env.ALLOW_PRIVATE_NETWORK_TARGETS) fail('ALLOW_PRIVATE_NETWORK_TARGETS', 'Only allowed when NODE_ENV=test');
      if (env.GOOGLE_API_BASE_URL) fail('GOOGLE_API_BASE_URL', 'Only allowed when NODE_ENV=test');
    }
    const google = [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REDIRECT_URI].filter(Boolean).length;
    if (google !== 0 && google !== 3) {
      fail('GOOGLE_CLIENT_ID', 'Set all three GOOGLE_* variables, or none of them');
    }
    if (google === 3 && env.COOKIE_SAMESITE === 'strict') {
      fail('COOKIE_SAMESITE', 'Use lax with Gmail: strict cookies are not sent when Google returns to the app');
    }
    if (env.NODE_ENV === 'production') {
      if (!env.UPLOAD_STORAGE_PATH || !path.isAbsolute(env.UPLOAD_STORAGE_PATH)) {
        fail('UPLOAD_STORAGE_PATH', 'Must be the absolute mount path of the persistent disk in production');
      }
      for (const url of [...env.FRONTEND_URL, env.BACKEND_URL]) {
        if (!url.startsWith('https://')) fail('FRONTEND_URL', `Production URLs must use https: ${url}`);
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

/** Throws one readable error that names every bad variable and never prints a value. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || 'environment'}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}

export const ENV = Symbol('ENV');

export function storageRoot(env: Env): string {
  return path.resolve(env.UPLOAD_STORAGE_PATH || './data');
}
