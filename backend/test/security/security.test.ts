import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { bootstrap, EMAIL, login, ORIGIN, PASSWORD, SECRET, startApp, type TestApp } from '../helpers/app.js';
import { makePdf } from '../helpers/files.js';

let t: TestApp;
const body = { email: EMAIL, password: PASSWORD };

describe('account creation', () => {
  beforeEach(async () => { t = await startApp(); return () => t.close(); });

  it('refuses registration with 403, before and after the first account', async () => {
    await t.agent().post('/api/auth/register').send(body).expect(403);
    await bootstrap(t).expect(201);
    const r = await t.agent().post('/api/auth/register').send({ email: 'other@example.com', password: PASSWORD }).expect(403);
    expect(r.body.code).toBe('REGISTRATION_DISABLED');
    expect(await t.prisma.user.count()).toBe(1);
  });
  it('needs the right secret', async () => {
    await t.agent().post('/api/auth/bootstrap').send(body).expect(403);
    await bootstrap(t, body, 'wrong').expect(403);
    expect(await t.prisma.user.count()).toBe(0);
  });
  it('works once', async () => {
    await bootstrap(t).expect(201);
    const again = await bootstrap(t, { ...body, email: 'second@example.com' }).expect(403);
    expect(again.body.code).toBe('BOOTSTRAP_UNAVAILABLE');
    expect(await t.prisma.user.count()).toBe(1);
  });
  it('stays closed even if the account row disappears', async () => {
    await bootstrap(t).expect(201);
    await t.prisma.user.deleteMany();
    await bootstrap(t).expect(403);
  });
  it('lets one of several simultaneous attempts through', async () => {
    const results = await Promise.all([1, 2, 3, 4].map((i) => bootstrap(t, { ...body, email: `u${i}@example.com` })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 403, 403, 403]);
    expect(await t.prisma.user.count()).toBe(1);
  });
  it('is also prevented by the database itself', async () => {
    await bootstrap(t).expect(201);
    await expect(t.prisma.user.create({ data: { email: 'x@example.com', passwordHash: 'x' } })).rejects.toThrow(/SINGLE_USER_MODE/);
    await expect(t.prisma.$executeRaw`INSERT INTO "User" ("id","email","passwordHash","updatedAt") VALUES (gen_random_uuid(),'y@example.com','x',now())`).rejects.toThrow(/SINGLE_USER_MODE/);
  });
  it('refuses weak passwords and stores an Argon2id hash', async () => {
    await bootstrap(t, { ...body, password: 'short' }).expect(400);
    await bootstrap(t).expect(201);
    expect((await t.prisma.user.findFirstOrThrow()).passwordHash).toMatch(/^\$argon2id\$/);
  });
});

it('has no bootstrap without a configured secret', async () => {
  const app = await startApp({ BOOTSTRAP_SECRET: '' });
  await app.agent().post('/api/auth/bootstrap').set('x-bootstrap-secret', '').send(body).expect(403);
  await app.close();
});

describe('sessions', () => {
  beforeAll(async () => { t = await startApp(); });
  afterAll(() => t.close());

  it('sets HTTP-only cookies and returns no token in the body', async () => {
    await bootstrap(t).expect(201);
    const r = await t.agent().post('/api/auth/login').send(body).expect(200);
    const cookies = r.headers['set-cookie'] as unknown as string[];
    expect(cookies).toHaveLength(2);
    for (const c of cookies) expect(c).toMatch(/HttpOnly; SameSite=Lax/i);
    expect(r.body).toEqual({ ok: true });
  });
  it('gives the same answer for a wrong password and an unknown email', async () => {
    const a = await t.agent().post('/api/auth/login').send({ ...body, password: 'wrong' }).expect(401);
    const b = await t.agent().post('/api/auth/login').send({ email: 'nobody@example.com', password: 'wrong' }).expect(401);
    expect(a.body).toEqual(b.body);
  });
  it('rejects forged, expired and misused tokens', async () => {
    const userId = await t.userId();
    const session = await t.prisma.session.findFirstOrThrow();
    const jwt = new JwtService();
    const claims = { sid: session.id, typ: 'access', sub: userId };
    const bad = [
      'garbage', jwt.sign(claims, { secret: 'wrong'.repeat(10) }), jwt.sign(claims, { secret: 'a'.repeat(40), expiresIn: -10 }), jwt.sign({ ...claims, typ: 'refresh' }, { secret: 'a'.repeat(40) }),
      jwt.sign({ ...claims, sid: randomUUID() }, { secret: 'a'.repeat(40) }), `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.`,
    ];
    for (const token of bad) await t.agent().get('/api/auth/me').set('Cookie', `cp_access=${token}`).expect(401);
    await t.agent().get('/api/auth/me').set('Cookie', `cp_access=${jwt.sign(claims, { secret: 'a'.repeat(40) })}`).expect(200);
  });
  it('rotates refresh tokens and ends the session when an old one is used again', async () => {
    const first = await t.agent().post('/api/auth/login').send(body).expect(200);
    const cookie = (r: { headers: Record<string, unknown> }) => (r.headers['set-cookie'] as string[]).find((c) => c.startsWith('cp_refresh'))!.split(';')[0];
    const old = cookie(first);
    const second = await t.agent().post('/api/auth/refresh').set('Cookie', old).expect(200);
    expect(cookie(second)).not.toBe(old);
    // Within the grace period this is most likely a second tab.
    await t.agent().post('/api/auth/refresh').set('Cookie', old).expect(401);
    const third = await t.agent().post('/api/auth/refresh').set('Cookie', cookie(second)).expect(200);
    await t.prisma.session.updateMany({ data: { rotatedAt: new Date(Date.now() - 60_000) } });
    await t.agent().post('/api/auth/refresh').set('Cookie', cookie(second)).expect(401);
    await t.agent().post('/api/auth/refresh').set('Cookie', cookie(third)).expect(401);
    expect(await t.prisma.auditLog.count({ where: { action: 'session.reuse_detected' } })).toBe(1);
  });
  it('stores only hashes of refresh tokens', async () => {
    for (const s of await t.prisma.session.findMany()) expect(s.refreshTokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
  it('makes logout final on the server', async () => {
    const r = await t.agent().post('/api/auth/login').send(body).expect(200);
    const cookies = (r.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
    await t.agent().get('/api/auth/me').set('Cookie', cookies).expect(200);
    await t.agent().post('/api/auth/logout').set('Cookie', cookies).expect(200);
    await t.agent().get('/api/auth/me').set('Cookie', cookies).expect(401);
    await t.agent().post('/api/auth/refresh').set('Cookie', cookies).expect(401);
  });
  it('ends other sessions when the password changes', async () => {
    const [here, there] = [await login(t), await login(t)];
    await here.post('/api/auth/password').send({ currentPassword: 'wrong', newPassword: 'a brand new password 1' }).expect(403);
    await here.post('/api/auth/password').send({ currentPassword: PASSWORD, newPassword: 'a brand new password 1' }).expect(200);
    await here.get('/api/auth/me').expect(200);
    await there.get('/api/auth/me').expect(401);
    await here.post('/api/auth/password').send({ currentPassword: 'a brand new password 1', newPassword: PASSWORD }).expect(200);
  });
});

describe('access', () => {
  beforeAll(async () => { t = await startApp(); });
  afterAll(() => t.close());

  it('refuses every private route without a login', async () => {
    const id = randomUUID();
    const routes = [
      'auth/me', 'profile', 'preferences', 'preferences/hosts', 'preferences/answers', 'resumes', `resumes/versions/${id}`, `resumes/versions/${id}/file`, 'jobs', `jobs/${id}`, 'job-sources', 'applications',
      `applications/${id}`, `applications/${id}/attempts/${id}/screenshot`, 'calendar/events', 'email/accounts', 'email/events', 'email/gmail/callback', 'notifications', 'tasks', 'executions', 'ai/status', 'ai/usage', 'dashboard',
      'data/exports', `data/exports/${id}/file`, 'health/details',
    ];
    for (const r of routes) expect((await t.agent().get(`/api/${r}`)).status, r).toBe(401);
    for (const r of ['jobs', 'resumes', 'applications', 'ai/test', 'data/delete-job-search', 'jobs/discover']) expect((await t.agent().post(`/api/${r}`)).status, r).toBe(401);
  });
  it('keeps resume files private and out of any public path', async () => {
    const a = await login(t);
    const up = await a.post('/api/resumes').attach('file', await makePdf(), 'resume.pdf').expect(201);
    const file = `/api/resumes/versions/${up.body.id}/file`;
    expect((await a.get(file).expect(200)).headers['cache-control']).toContain('no-store');
    await t.agent().get(file).expect(401);
    const v = await t.prisma.resumeVersion.findFirstOrThrow();
    for (const path of [`/${v.storageKey}`, `/api/${v.storageKey}`, '/api/resumes/versions/..%2f..%2fetc%2fpasswd/file']) expect([400, 404]).toContain((await a.get(path)).status);
    expect(JSON.stringify((await a.get('/api/resumes')).body)).not.toContain(v.storageKey);
  });
  it('hides rows that belong to someone else', async () => {
    const a = await login(t);
    // Multi-user mode is switched on only in the database, to create a second owner.
    await t.prisma.appConfig.update({ where: { id: 1 }, data: { appMode: 'multi-user' } });
    const other = await t.prisma.user.create({ data: { email: 'other@example.com', passwordHash: 'x', profile: { create: { skills: { create: { name: 'X', normalizedName: 'x' } } } } }, include: { profile: { include: { skills: true } } } });
    await t.prisma.appConfig.update({ where: { id: 1 }, data: { appMode: 'single-user' } });
    const job = await t.prisma.job.create({ data: { userId: other.id, sourceType: 'MANUAL', title: 'T', company: 'C', description: 'D', fingerprint: 'f' } });
    const app = await t.prisma.application.create({ data: { userId: other.id, jobId: job.id, source: 'MANUAL' } });
    const event = await t.prisma.calendarEvent.create({ data: { userId: other.id, type: 'CUSTOM', title: 'x', startsAt: new Date(), endsAt: new Date() } });
    await a.get(`/api/jobs/${job.id}`).expect(404);
    await a.get(`/api/applications/${app.id}`).expect(404);
    await a.patch(`/api/applications/${app.id}`).send({ notes: 'x' }).expect(404);
    await a.post(`/api/applications/${app.id}/status`).send({ status: 'APPLIED' }).expect(404);
    await a.post('/api/applications').send({ jobId: job.id }).expect(404);
    await a.patch(`/api/calendar/events/${event.id}`).send({ title: 'mine' }).expect(404);
    await a.delete(`/api/calendar/events/${event.id}`).expect(404);
    await a.delete(`/api/profile/skills/${other.profile!.skills[0].id}`).expect(404);
    expect((await a.get('/api/jobs')).body.total).toBe(0);
    // A user id in the body is dropped.
    await a.patch('/api/profile').send({ userId: other.id, fullName: 'Changed' }).expect(200);
    expect((await t.prisma.profile.findUniqueOrThrow({ where: { userId: other.id } })).fullName).toBeNull();
    await t.prisma.user.delete({ where: { id: other.id } });
  });
  it('refuses changes that come from another site', async () => {
    const a = await login(t);
    await a.patch('/api/profile').set('Origin', 'https://evil.example').send({ fullName: 'X' }).expect(403);
    await a.patch('/api/profile').set('Sec-Fetch-Site', 'cross-site').send({ fullName: 'X' }).expect(403);
    await a.patch('/api/profile').set('Origin', ORIGIN).send({ fullName: 'Asha Rao' }).expect(200);
    expect((await a.get('/api/profile').set('Origin', 'https://evil.example')).headers['access-control-allow-origin']).not.toBe('https://evil.example');
  });
  it('does not leak details in errors and sends security headers', async () => {
    const a = await login(t);
    const r = await a.get('/api/jobs/not-a-uuid').expect(400);
    expect(JSON.stringify(r.body)).not.toMatch(/prisma|select|stack/i);
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    await a.post('/api/profile/skills').set('Content-Type', 'application/json').send('{bad').expect(400);
    expect(JSON.stringify((await a.get('/api/health/details')).body)).not.toContain(SECRET);
  });
  it('refuses unsafe uploads and addresses', async () => {
    const a = await login(t);
    await a.post('/api/resumes').attach('file', Buffer.from('<script>'), 'resume.pdf').expect(400);
    await a.post('/api/resumes').expect(400);
    await a.patch('/api/profile').send({ portfolioUrl: 'javascript:alert(1)' }).expect(400);
  });
});

describe('limits', () => {
  it('slows down failed logins, also with the right password afterwards', async () => {
    t = await startApp({ LOGIN_MAX_FAILURES: '3' });
    await bootstrap(t).expect(201);
    for (let i = 0; i < 3; i += 1) await t.agent().post('/api/auth/login').send({ ...body, password: 'wrong' }).expect(401);
    const r = await t.agent().post('/api/auth/login').send(body).expect(429);
    expect(r.body.code).toBe('LOGIN_THROTTLED');
    await t.prisma.loginAttempt.updateMany({ data: { createdAt: new Date(Date.now() - 16 * 60_000) } });
    await t.agent().post('/api/auth/login').send(body).expect(200);
    await t.close();
  });
  it('limits requests per minute', async () => {
    t = await startApp({ RATE_LIMIT_PER_MINUTE: '15' });
    const codes: number[] = [];
    for (let i = 0; i < 20; i += 1) codes.push((await t.agent().get('/api/profile')).status);
    expect(codes.slice(0, 15)).toEqual(Array(15).fill(401));
    expect(codes.at(-1)).toBe(429);
    const logins: number[] = [];
    for (let i = 0; i < 12; i += 1) logins.push((await t.agent().post('/api/auth/login').send({ email: `x${i}@example.com`, password: 'y' })).status);
    expect(logins).toContain(429);
    expect((await t.agent().get('/api/health')).status).toBe(200);
    await t.close();
  });
});
