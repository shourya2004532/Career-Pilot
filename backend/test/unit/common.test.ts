import { describe, expect, it } from 'vitest';
import { CryptoService } from '../../src/common/crypto.service.js';
import { type Env, loadEnv } from '../../src/common/env.js';
import { isPrivateAddress, SafeHttpService } from '../../src/common/safe-http.service.js';
import { htmlToText, normalizeUrl } from '../../src/common/text.js';
import { monthRange, zonedTime } from '../../src/common/time.js';
import { robotsAllows } from '../../src/job-sources/robots.js';
import { backoffMs } from '../../src/queue/worker.service.js';

const good = {
  FRONTEND_URL: 'https://app.example.com', BACKEND_URL: 'https://api.example.com', DATABASE_URL: 'postgresql://u:p@h/db', JWT_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'b'.repeat(32), TOKEN_ENCRYPTION_KEY: '0'.repeat(64),
  NODE_ENV: 'production', UPLOAD_STORAGE_PATH: '/var/data/careerpilot',
};

describe('configuration', () => {
  it('accepts a complete production setup', () => expect(loadEnv(good)).toMatchObject({ APP_MODE: 'single-user', AI_MONTHLY_BUDGET: 200, AUTOMATION_ENABLED: false }));
  it.each([
    ['registration switched on', { ALLOW_REGISTRATION: 'true' }, 'ALLOW_REGISTRATION'], ['short secret', { JWT_SECRET: 'short' }, 'JWT_SECRET'], ['same secrets', { JWT_REFRESH_SECRET: 'a'.repeat(32) }, 'JWT_REFRESH_SECRET'],
    ['http in production', { FRONTEND_URL: 'http://app.example.com' }, 'FRONTEND_URL'], ['relative disk path', { UPLOAD_STORAGE_PATH: './data' }, 'UPLOAD_STORAGE_PATH'], ['object storage', { UPLOAD_STORAGE_TYPE: 's3' }, 'UPLOAD_STORAGE_TYPE'],
    ['test switch in production', { ALLOW_PRIVATE_NETWORK_TARGETS: 'true' }, 'ALLOW_PRIVATE_NETWORK_TARGETS'], ['half of the Google settings', { GOOGLE_CLIENT_ID: 'x' }, 'GOOGLE_CLIENT_ID'], ['SQLite', { DATABASE_URL: 'file:./dev.db' }, 'DATABASE_URL'],
    ['a key of the wrong length', { TOKEN_ENCRYPTION_KEY: 'abcd' }, 'TOKEN_ENCRYPTION_KEY'], ['short bootstrap secret', { BOOTSTRAP_SECRET: 'abc' }, 'BOOTSTRAP_SECRET'],
  ])('refuses %s', (_, change, name) => expect(() => loadEnv({ ...good, ...change })).toThrow(name));
  it('never prints a value', () => {
    try { loadEnv({ ...good, JWT_SECRET: 'hunter2' }); } catch (e) { expect((e as Error).message).not.toContain('hunter2'); }
  });
});

describe('encryption', () => {
  const crypto = new CryptoService({ TOKEN_ENCRYPTION_KEY: 'ab'.repeat(32) } as Env);
  it('accepts a base64 key, as Render generates it', () => {
    const other = new CryptoService({ TOKEN_ENCRYPTION_KEY: 'B0jrphAPOY7pg92AN0c9MN4yecczLMdwnx4OkA1KFUk=' } as Env);
    expect(other.decrypt(other.encrypt('x', 'a'), 'a')).toBe('x');
  });
  it('round-trips and hides the value', () => {
    const sealed = crypto.encrypt('refresh-token', 'user-1');
    expect(sealed).not.toContain('refresh');
    expect(crypto.decrypt(sealed, 'user-1')).toBe('refresh-token');
    expect(crypto.encrypt('refresh-token', 'user-1')).not.toBe(sealed);
  });
  it('fails for another owner, another key or a changed value', () => {
    const sealed = crypto.encrypt('x', 'user-1');
    expect(() => crypto.decrypt(sealed, 'user-2')).toThrow();
    expect(() => new CryptoService({ TOKEN_ENCRYPTION_KEY: 'cd'.repeat(32) } as Env).decrypt(sealed, 'user-1')).toThrow();
    expect(() => crypto.decrypt(`${sealed.slice(0, -2)}AA`, 'user-1')).toThrow();
  });
});

describe('SSRF protection', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:a00:1', '64:ff9b::7f00:1', '2002:7f00:1::', 'nonsense'])(
    '%s is private', (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('%s is public', (ip) => expect(isPrivateAddress(ip)).toBe(false));
  const http = new SafeHttpService({ ALLOW_PRIVATE_NETWORK_TARGETS: false } as Env);
  it.each(['http://example.com', 'https://localhost/x', 'https://127.0.0.1/', 'https://[::1]/', 'https://2130706433/', 'https://0x7f.1/', 'https://db.internal/', 'https://u:p@example.com/', 'https://example.com:8443/', 'file:///etc/passwd', 'gopher://x.com', 'nope'])(
    'refuses %s', (url) => expect(() => http.assertAllowedUrl(url)).toThrow());
  it('allows a normal https address', () => expect(http.assertAllowedUrl('https://example.com/jobs').host).toBe('example.com'));
});

describe('text and addresses', () => {
  it('reduces HTML to text', () => {
    expect(htmlToText('<p>Hi &amp; bye</p><script>alert(1)</script><ul><li>One</li></ul>')).toBe('Hi & bye\n\n• One');
    expect(htmlToText('&lt;p&gt;Coded&lt;/p&gt;')).toBe('Coded');
  });
  it('gives one form for the same page', () => {
    expect(normalizeUrl('https://www.Example.com/jobs/1/?utm_source=x&b=2&a=1#top')).toBe(normalizeUrl('http://example.com/jobs/1?a=1&b=2'));
    expect(normalizeUrl('javascript:alert(1)')).toBeNull();
  });
  it('follows robots.txt', () => {
    const txt = 'User-agent: *\nDisallow: /private/\nAllow: /private/jobs\nDisallow: /*.pdf$\n\nUser-agent: BadBot\nDisallow: /';
    expect(robotsAllows(txt, '/jobs')).toBe(true);
    expect(robotsAllows(txt, '/private/x')).toBe(false);
    expect(robotsAllows(txt, '/private/jobs/1')).toBe(true);
    expect(robotsAllows(txt, '/a.pdf')).toBe(false);
    expect(robotsAllows('User-agent: careerpilot\nDisallow: /\nUser-agent: *\nAllow: /', '/jobs')).toBe(false);
  });
});

describe('time', () => {
  it('uses the month in the user’s zone', () => {
    const r = monthRange(new Date('2026-12-31T19:00:00Z'), 'Asia/Kolkata');
    expect(r.key).toBe('2027-01');
    expect(r.start.toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });
  it('handles daylight saving time', () => {
    expect(zonedTime('America/New_York', 2026, 7, 1, 9).toISOString()).toBe('2026-07-01T13:00:00.000Z');
    expect(zonedTime('America/New_York', 2026, 12, 1, 9).toISOString()).toBe('2026-12-01T14:00:00.000Z');
  });
  it('waits longer after each failure, up to an hour', () => {
    expect(backoffMs(1, 0.5)).toBe(30_000);
    expect(backoffMs(2, 0.5)).toBe(120_000);
    expect(backoffMs(9, 1)).toBeLessThanOrEqual(3_600_000 * 1.2);
  });
});
