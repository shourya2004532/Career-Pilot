import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { login, ORIGIN, seedProfile, startApp, type TestApp } from '../helpers/app.js';
import { type MockGoogle, startMockGoogle } from '../helpers/mock-servers.js';

let t: TestApp;
let a: Awaited<ReturnType<typeof login>>;
let google: MockGoogle;
let m = 0;

beforeAll(async () => {
  google = await startMockGoogle();
  t = await startApp({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'google-secret', GOOGLE_REDIRECT_URI: `${ORIGIN}/api/email/gmail/callback`, GOOGLE_API_BASE_URL: google.url });
  a = await login(t);
  await seedProfile(a);
});
afterAll(async () => { await t.close(); await google.close(); });

const track = async (company: string, title = 'Backend Engineer', status: string | null = 'APPLIED') => {
  const job = (await a.post('/api/jobs').send({ title, company, description: 'Node.js' }).expect(201)).body;
  const id = (await a.post('/api/applications').send({ jobId: job.id }).expect(201)).body.id as string;
  if (status) await a.post(`/api/applications/${id}/status`).send({ status }).expect(200);
  return id;
};
const statusOf = async (id: string) => (await a.get(`/api/applications/${id}`)).body.status as string;
const deliver = (o: { from: string; subject: string; text: string; auth?: boolean; ics?: string; labels?: string[] }) => { m += 1; google.deliver({ id: `m${m}`, ...o }); return `m${m}`; };
const sync = async () => {
  const { accounts } = (await a.get('/api/email/accounts')).body;
  await a.post(`/api/email/accounts/${accounts[0].id}/sync`).expect(202);
  await t.worker.drain();
};
const event = async (messageId: string) => t.prisma.emailEvent.findFirst({ where: { providerMessageId: messageId } });

async function connect(code = 'good-code') {
  const url = new URL((await a.post('/api/email/gmail/connect').expect(200)).body.url);
  return { url, back: await a.get('/api/email/gmail/callback').query({ code, state: url.searchParams.get('state') }) };
}

describe('connecting Gmail', () => {
  it('asks only for reading, with PKCE', async () => {
    const { url } = await connect('bad-code');
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/gmail.readonly');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  });
  it('refuses a state from another session, a missing verifier and a refused code', async () => {
    const other = await login(t);
    const state = new URL((await a.post('/api/email/gmail/connect')).body.url).searchParams.get('state');
    const stolen = await other.get('/api/email/gmail/callback').query({ code: 'good-code', state });
    expect(stolen.headers.location).toContain('gmail=failed');
    expect((await connect('bad-code')).back.headers.location).toContain('gmail=failed');
    expect((await a.get('/api/email/gmail/callback').query({ error: 'access_denied' })).headers.location).toContain('gmail=cancelled');
    expect(await t.prisma.emailAccount.count()).toBe(0);
  });
  it('refuses a connection without the Gmail permission', async () => {
    google.state.scope = 'openid';
    expect((await connect()).back.headers.location).toContain('SCOPE_MISSING');
    google.state.scope = 'https://www.googleapis.com/auth/gmail.readonly';
  });
  it('connects and encrypts the tokens', async () => {
    const { back } = await connect();
    expect(back.status).toBe(302);
    expect(back.headers.location).toBe(`${ORIGIN}/email?gmail=connected`);
    const row = await t.prisma.emailAccount.findFirstOrThrow();
    expect(row.emailAddress).toBe('me@example.com');
    expect(row.refreshTokenEnc).not.toContain('refresh-secret');
    expect(JSON.stringify((await a.get('/api/email/accounts')).body)).not.toMatch(/Enc|access-|secret/);
    expect(google.state.tokenRequests.at(-1)!.get('code_verifier')).toBeTruthy();
    await t.worker.drain();
  });
});

describe('synchronisation', () => {
  beforeEach(() => { google.state.fullReads.length = 0; });

  it('updates the status on strong evidence', async () => {
    const id = await track('Globex', 'Backend Engineer', null);
    const msg = deliver({ from: 'Globex Careers <careers@globex.com>', subject: 'Thank you for applying to Globex', text: 'We have received your application for Backend Engineer.' });
    await sync();
    expect(await event(msg)).toMatchObject({ classification: 'APPLICATION_CONFIRMATION', reviewState: 'APPLIED', applicationId: id });
    expect(await statusOf(id)).toBe('APPLIED');
    const app = (await a.get(`/api/applications/${id}`)).body;
    expect(app.history[0]).toMatchObject({ origin: 'EMAIL', toStatus: 'APPLIED' });
  });
  it('reads new mail only, handles each message once, and opens only relevant ones', async () => {
    const private1 = deliver({ from: 'Sam <sam@friends.example>', subject: 'Dinner?', text: 'Pizza at eight' });
    const sent = deliver({ from: 'me@example.com', subject: 'My application to Globex', text: 'Thank you for applying', labels: ['SENT'] });
    await sync();
    expect(google.state.fullReads).not.toContain(private1);
    expect(google.state.fullReads).not.toContain(sent);
    expect(await event(private1)).toBeNull();
    const before = await t.prisma.emailEvent.count();
    await sync();
    google.state.historyExpired = true;
    await sync();
    google.state.historyExpired = false;
    expect(await t.prisma.emailEvent.count()).toBe(before);
  });
  it('stores no message body', async () => {
    const columns = await t.prisma.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name = 'EmailEvent'`;
    expect(columns.map((c) => c.column_name)).not.toEqual(expect.arrayContaining(['body']));
    for (const e of await t.prisma.emailEvent.findMany()) expect((e.snippet ?? '').length).toBeLessThanOrEqual(200);
  });
  it.each([
    ['a sender that failed authentication', { from: 'Initech <hr@initech.com>', auth: false }], ['a sender with another domain', { from: 'HR <hr@free-mail.example>' }],
  ])('only asks the user for %s', async (_, o) => {
    const id = (await t.prisma.application.findFirst({ where: { job: { company: 'Initech' } } }))?.id ?? (await track('Initech'));
    const msg = deliver({ subject: 'Offer from Initech', text: 'We are pleased to offer you the Backend Engineer position at Initech.', ...o });
    await sync();
    expect((await event(msg))!.reviewState).toBe('NEEDS_REVIEW');
    expect(await statusOf(id)).toBe('APPLIED');
  });
  it('asks when two applications fit', async () => {
    const [x, y] = [await track('Twins', 'Backend Engineer'), await track('Twins', 'Data Analyst')];
    const msg = deliver({ from: 'Twins <jobs@twins.com>', subject: 'Your application', text: 'Unfortunately, we will not be moving forward with your application.' });
    await sync();
    expect(await event(msg)).toMatchObject({ classification: 'REJECTION', reviewState: 'NEEDS_REVIEW', applicationId: null });
    expect([await statusOf(x), await statusOf(y)]).toEqual(['APPLIED', 'APPLIED']);
    const e = (await event(msg))!;
    await a.post(`/api/email/events/${e.id}/correct`).send({ classification: 'REJECTION', applicationId: y, updateStatus: true }).expect(204);
    expect(await statusOf(y)).toBe('REJECTED');
    expect((await event(msg))!.reviewState).toBe('CORRECTED');
  });
  it('adds a certain interview to the calendar and asks about an uncertain one', async () => {
    const id = await track('Hooli');
    const ics = 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nDTSTART;TZID=Asia/Kolkata:20300610T150000\r\nDTEND;TZID=Asia/Kolkata:20300610T160000\r\nSUMMARY:Interview\r\nLOCATION:https://meet.google.com/abc-defg-hij\r\nEND:VEVENT\r\nEND:VCALENDAR';
    const one = deliver({ from: 'Hooli <talent@hooli.com>', subject: 'Interview invitation: Backend Engineer', text: 'We would like to invite you to an interview.', ics });
    await sync();
    expect(await statusOf(id)).toBe('INTERVIEW');
    const sure = await t.prisma.calendarEvent.findFirstOrThrow({ where: { emailEventId: (await event(one))!.id }, include: { interview: true } });
    expect(sure).toMatchObject({ status: 'SCHEDULED', applicationId: id, startsAt: new Date('2030-06-10T09:30:00Z') });
    expect(sure.interview).toMatchObject({ meetingUrl: 'https://meet.google.com/abc-defg-hij' });
    const two = deliver({ from: 'Hooli <talent@hooli.com>', subject: 'Interview scheduled: technical round', text: 'Your interview has been scheduled for 12 June 2030 at 11.' + ' Time: 12 June 2030, 11:00 am' });
    await sync();
    const unsure = await t.prisma.calendarEvent.findFirstOrThrow({ where: { emailEventId: (await event(two))!.id } });
    expect(unsure).toMatchObject({ status: 'NEEDS_CONFIRMATION', type: 'TECHNICAL_ROUND' });
    expect(unsure.confirmReason).toContain('time zone');
    const r = (await a.patch(`/api/calendar/events/${unsure.id}`).send({ status: 'SCHEDULED' }).expect(200)).body;
    expect(r).toMatchObject({ status: 'SCHEDULED', confirmReason: null });
  });
  it('asks to connect again when Google ends the access, and forgets the tokens on disconnect', async () => {
    await t.prisma.emailAccount.updateMany({ data: { accessTokenExpiresAt: new Date(0) } });
    await sync();
    expect((await t.prisma.emailAccount.findFirstOrThrow()).status).toBe('CONNECTED');
    google.state.refreshWorks = false;
    await t.prisma.emailAccount.updateMany({ data: { accessTokenExpiresAt: new Date(0) } });
    await sync();
    const row = await t.prisma.emailAccount.findFirstOrThrow();
    expect(row.status).toBe('NEEDS_RECONNECT');
    await a.post(`/api/email/accounts/${row.id}/disconnect`).expect(204);
    expect(await t.prisma.emailAccount.findFirstOrThrow()).toMatchObject({ status: 'DISCONNECTED', accessTokenEnc: null, refreshTokenEnc: null });
    expect(google.state.revoked).toContain('refresh-secret');
  });
});

describe('calendar', () => {
  it('creates, moves, completes and deletes', async () => {
    const id = await track('Calendar Co');
    const e = (await a.post('/api/calendar/events').send({ type: 'INTERVIEW', title: 'Call', startsAt: '2030-01-01T10:00:00Z', endsAt: '2030-01-01T10:30:00Z', applicationId: id, round: 'First' }).expect(201)).body;
    expect(e.interview.round).toBe('First');
    const moved = (await a.patch(`/api/calendar/events/${e.id}`).send({ startsAt: '2030-01-02T10:00:00Z' }).expect(200)).body;
    expect(moved.endsAt).toBe('2030-01-02T10:30:00.000Z');
    await a.post('/api/calendar/events').send({ type: 'CUSTOM', title: 'x', startsAt: '2030-01-02T10:00:00Z', endsAt: '2030-01-01T10:00:00Z' }).expect(400);
    expect((await a.patch(`/api/calendar/events/${e.id}`).send({ status: 'COMPLETED' })).body.status).toBe('COMPLETED');
    expect((await a.get('/api/calendar/events?from=2030-01-01T00:00:00Z&to=2030-02-01T00:00:00Z')).body).toHaveLength(1);
    await a.delete(`/api/calendar/events/${e.id}`).expect(204);
    expect(await t.prisma.interview.count({ where: { calendarEventId: e.id } })).toBe(0);
  });
  it('reminds once, and again after the event was moved', async () => {
    const start = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    const e = (await a.post('/api/calendar/events').send({ type: 'CUSTOM', title: 'Remind me', startsAt: start(30), endsAt: start(60), reminderMinutes: 60 }).expect(201)).body;
    await Promise.all([t.scheduler.tick(), t.scheduler.tick()]);
    const count = () => t.prisma.notification.count({ where: { type: 'REMINDER', title: 'Remind me' } });
    expect(await count()).toBe(1);
    await a.patch(`/api/calendar/events/${e.id}`).send({ startsAt: start(45) }).expect(200);
    await t.scheduler.tick();
    expect(await count()).toBe(2);
  });
});

describe('dashboard and data', () => {
  it('sums up the search', async () => {
    const d = (await a.get('/api/dashboard').expect(200)).body;
    expect(d.applications.interviewed).toBeGreaterThanOrEqual(1);
    expect(d.applications.sent).toBeGreaterThan(3);
    expect(d.weekly).toHaveLength(8);
    expect(d.weekly.at(-1).applications).toBeGreaterThan(3);
    expect(d.setup).toMatchObject({ profile: true, preferences: true, email: false });
  });
  it('exports everything except secrets', async () => {
    const { id } = (await a.post('/api/data/exports').expect(202)).body;
    await t.worker.drain();
    const r = await a.get(`/api/data/exports/${id}/file`).expect(200);
    const text = JSON.stringify(r.body);
    expect(r.body.applications.length).toBeGreaterThan(3);
    for (const secret of ['passwordHash', 'argon2', 'refreshToken', 'TokenEnc', 'storageKey']) expect(text).not.toContain(secret);
    await t.agent().get(`/api/data/exports/${id}/file`).expect(401);
  });
  it('deletes the job search only with the password, and keeps the profile', async () => {
    await a.post('/api/data/delete-job-search').send({ password: 'wrong' }).expect(403);
    const r = (await a.post('/api/data/delete-job-search').send({ password: 'correct horse battery 9' }).expect(200)).body;
    expect(r.jobs).toBeGreaterThan(3);
    expect((await a.get('/api/jobs')).body.total).toBe(0);
    expect((await a.get('/api/profile')).body.skills.length).toBe(3);
  });
});
