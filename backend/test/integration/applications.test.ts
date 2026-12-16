import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { login, seedProfile, startApp, type TestApp } from '../helpers/app.js';
import { makePdf } from '../helpers/files.js';
import { type MockAi, type MockPortal, MODEL, type PortalVariant, startMockAi, startMockPortal } from '../helpers/mock-servers.js';

let t: TestApp;
let a: Awaited<ReturnType<typeof login>>;
let ai: MockAi;
let portal: MockPortal;
let n = 0;

beforeAll(async () => {
  [ai, portal] = [await startMockAi(), await startMockPortal()];
  t = await startApp({ AICREDITS_API_KEY: 'sk-test', AICREDITS_BASE_URL: ai.url, AICREDITS_MODEL: MODEL, AUTOMATION_ENABLED: 'true' });
  a = await login(t);
  await seedProfile(a);
  await a.post('/api/resumes').attach('file', await makePdf(), 'asha.pdf').expect(201);
  await a.patch('/api/preferences').send({ aiMatchThreshold: 100, maxApplicationsPerDay: 50 }).expect(200);
});
afterAll(async () => { await t.close(); await ai.close(); await portal.close(); });

const aiWith = (answer: string | null) => ai.respond((c) => {
  if (c.system.includes('cover letter')) return { json: { letter: 'I build APIs with Node.js and PostgreSQL at Initrode. I would like to do that at your company.' } };
  if (c.system.includes('Answer job application')) return { json: { answers: [{ n: 1, personal: false, answer }] } };
  return { json: {} };
});

beforeEach(async () => {
  portal.submissions.length = 0;
  portal.setVariant('normal');
  aiWith('I enjoy building APIs with Node.js, as I do at Initrode.');
  await a.put('/api/preferences/automation-mode').send({ mode: 'ASSISTED' }).expect(200);
  await a.post('/api/preferences/hosts').send({ host: new URL(portal.url).host, level: 'SUBMIT', basis: 'Test portal', confirmed: true }).expect(201);
  await t.prisma.savedAnswer.deleteMany();
});

async function application(url = `${portal.url}/apply`): Promise<string> {
  n += 1;
  const job = (await a.post('/api/jobs').send({ title: 'Backend Engineer', company: `Acme ${n}`, url: `${url}?job=${n}`, description: 'Node.js and PostgreSQL in Bengaluru' }).expect(201)).body;
  return (await a.post('/api/applications').send({ jobId: job.id }).expect(201)).body.id;
}
const get = async (id: string) => (await a.get(`/api/applications/${id}`).expect(200)).body;
async function prepare(id: string) {
  await a.post(`/api/applications/${id}/prepare`).expect(202);
  await t.worker.drain();
  return get(id);
}
interface Q { id: string; label: string; category: string; answer: string | null; answerSource: string; issue: string | null; highImpact: boolean; suggestion: string | null }
const q = (app: { questions: Q[] }, re: RegExp) => app.questions.find((x) => re.test(x.label))!;
async function answerAll(app: { id: string; questions: Q[] }, remember = false) {
  return (await a.put(`/api/applications/${app.id}/answers`).send({ answers: [{ id: q(app, /salary/).id, answer: '1800000', remember }, { id: q(app, /authorized/).id, answer: 'Yes', remember }] }).expect(200)).body;
}
async function ready() { return answerAll(await prepare(await application())); }
async function submit(id: string) {
  await a.post(`/api/applications/${id}/run`).send({ action: 'submit', confirmed: true }).expect(202);
  await t.worker.drain();
  return get(id);
}

describe('tracker', () => {
  it('allows one application per job, also at the same moment', async () => {
    const job = (await a.post('/api/jobs').send({ title: 'Backend Engineer', company: 'Solo', description: 'Node.js' })).body;
    const results = await Promise.all([1, 2, 3].map(() => a.post('/api/applications').send({ jobId: job.id })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });
  it('records every change and refuses impossible ones', async () => {
    const id = await application();
    await a.post(`/api/applications/${id}/status`).send({ status: 'OFFER' }).expect(409);
    const r = (await a.post(`/api/applications/${id}/status`).send({ status: 'APPLIED', note: 'On their site' }).expect(200)).body;
    expect(r.appliedAt).not.toBeNull();
    await a.post(`/api/applications/${id}/status`).send({ status: 'REJECTED' }).expect(200);
    await a.post(`/api/applications/${id}/status`).send({ status: 'INTERVIEW' }).expect(409);
    await a.post(`/api/applications/${id}/status`).send({ status: 'INTERVIEW', correction: true }).expect(400);
    await a.post(`/api/applications/${id}/status`).send({ status: 'INTERVIEW', correction: true, note: 'Wrong email' }).expect(200);
    const { history } = await get(id);
    expect(history.map((h: { toStatus: string }) => h.toStatus)).toEqual(['INTERVIEW', 'REJECTED', 'APPLIED', 'SAVED']);
    expect(history[0].note).toContain('Correction');
  });
  it('saves notes and protects a resume that is in use', async () => {
    const id = await application();
    const resume = (await a.get('/api/resumes')).body[0];
    await a.patch(`/api/applications/${id}`).send({ notes: 'Call Priya', resumeVersionId: resume.versions[0].id }).expect(204);
    expect((await get(id)).notes).toBe('Call Priya');
    expect((await a.delete(`/api/resumes/${resume.id}`).expect(409)).body.code).toBe('RESUME_IN_USE');
  });
});

describe('preparation', () => {
  it('fills in facts and leaves personal decisions to the user', async () => {
    const app = await prepare(await application());
    expect(app.status).toBe('PENDING_REVIEW');
    expect(q(app, /First name/)).toMatchObject({ answer: 'Asha', answerSource: 'PROFILE' });
    expect(q(app, /Email/)).toMatchObject({ answer: 'me@example.com' });
    expect(q(app, /Resume/)).toMatchObject({ answer: 'resume' });
    expect(q(app, /Why/)).toMatchObject({ answerSource: 'AI' });
    for (const re of [/salary/, /authorized/]) expect(q(app, re)).toMatchObject({ answer: null, highImpact: true, issue: 'Only you can answer this.' });
    expect(app.coverLetterBy).toBe('AI');
    expect(app.resumeVersion.fileName).toBe('asha.pdf');
    expect(portal.submissions).toHaveLength(0);
    const asked = ai.calls.filter((c) => c.system.includes('Answer job application')).at(-1)!;
    expect(asked.user).not.toMatch(/salary|authorized/i);
  });
  it('becomes ready once the user has answered', async () => {
    const app = await ready();
    expect(app.status).toBe('READY_TO_APPLY');
    expect(app.automation.submitBlockedBy).toEqual([]);
  });
  it('rejects an AI answer with an invented claim', async () => {
    aiWith('I ran Kubernetes at Google for 9 years.');
    expect(q(await prepare(await application()), /Why/)).toMatchObject({ answer: null, issue: 'An answer is needed.' });
  });
  it('reuses an answer only for the same question', async () => {
    await answerAll(await prepare(await application()), true);
    const second = await prepare(await application());
    expect(second.status).toBe('READY_TO_APPLY');
    expect(q(second, /salary/)).toMatchObject({ answer: '1800000', answerSource: 'SAVED_ANSWER' });
  });
  it.each<[PortalVariant, RegExp]>([['captcha', /CAPTCHA/], ['login', /login/], ['steps', /several steps/]])('stops at: %s', async (variant, why) => {
    portal.setVariant(variant);
    const app = await prepare(await application());
    expect(app.status).toBe('PENDING_REVIEW');
    expect(app.reviewReasons.join(' ')).toMatch(why);
  });
  it('does not open a site that was not allowed, or any site in manual mode', async () => {
    await t.prisma.automationHostPermission.deleteMany();
    expect((await prepare(await application())).questions).toEqual([]);
    await a.put('/api/preferences/automation-mode').send({ mode: 'MANUAL' }).expect(200);
    const app = await prepare(await application());
    expect(app.status).toBe('READY_TO_APPLY');
    expect(app.questions).toEqual([]);
    expect(app.coverLetter).toBeTruthy();
  });
});

describe('submission', () => {
  it('sends the form, checks the confirmation and keeps the evidence', async () => {
    const app = await submit((await ready()).id);
    expect(app.status).toBe('APPLIED');
    expect(app.attempts).toHaveLength(1);
    expect(app.attempts[0]).toMatchObject({ status: 'VERIFIED', hasScreenshot: true });
    expect(app.attempts[0].evidenceText).toMatch(/Thank you for applying/);
    expect(app.history[0]).toMatchObject({ toStatus: 'APPLIED', origin: 'AUTOMATION' });
    expect(portal.submissions).toHaveLength(1);
    const sent = portal.submissions[0];
    for (const part of ['name="first_name"\r\n\r\nAsha', 'name="salary"\r\n\r\n1800000', 'name="auth"\r\n\r\n1', 'filename="asha.pdf"', '%PDF-']) expect(sent).toContain(part);
    const shot = await a.get(`/api/applications/${app.id}/attempts/${app.attempts[0].id}/screenshot`).expect(200);
    expect(shot.headers['content-type']).toContain('image/png');
    expect((await a.post(`/api/applications/${app.id}/run`).send({ action: 'submit', confirmed: true }).expect(409)).body.code).toBe('AUTOMATION_BLOCKED');
    await a.put(`/api/applications/${app.id}/answers`).send({ answers: [{ id: app.questions[0].id, answer: 'Changed' }] }).expect(409);
  });
  it('needs a confirmation from the user', async () => {
    await a.post(`/api/applications/${(await ready()).id}/run`).send({ action: 'submit' }).expect(400);
  });
  it('only fills the form when asked to', async () => {
    const app = await ready();
    await a.post(`/api/applications/${app.id}/run`).send({ action: 'fill' }).expect(202);
    await t.worker.drain();
    const after = await get(app.id);
    expect(after.status).toBe('READY_TO_APPLY');
    expect(after.attempts[0]).toMatchObject({ status: 'NOT_SUBMITTED', hasScreenshot: true });
    expect(portal.submissions).toHaveLength(0);
    expect((await submit(app.id)).status).toBe('APPLIED');
  });
  it('treats a missing confirmation as uncertain and never sends twice', async () => {
    const app = await ready();
    portal.setVariant('silent');
    const after = await submit(app.id);
    expect(portal.submissions).toHaveLength(1);
    expect(after.status).toBe('PENDING_REVIEW');
    expect(after.attempts[0].status).toBe('UNCERTAIN');
    await a.post(`/api/applications/${app.id}/run`).send({ action: 'submit', confirmed: true }).expect(409);
    await a.post(`/api/applications/${app.id}/attempts/${after.attempts[0].id}/resolve`).send({ submitted: true, note: 'They emailed me' }).expect(204);
    expect((await get(app.id)).status).toBe('APPLIED');
    expect(portal.submissions).toHaveLength(1);
  });
  it('knows that nothing was sent when the site refused before sending', async () => {
    const app = await ready();
    portal.setVariant('rejecting');
    const after = await submit(app.id);
    expect(after.attempts[0].status).toBe('NOT_SUBMITTED');
    expect(after.reviewReasons[0]).toContain('Please try later');
    expect(portal.submissions).toHaveLength(0);
  });
  it('treats a dropped connection after the click as uncertain', async () => {
    const app = await ready();
    portal.setVariant('crash');
    const after = await submit(app.id);
    const sent = portal.submissions.length;
    expect(after.attempts.every((x: { status: string }) => x.status === 'UNCERTAIN')).toBe(true);
    await t.prisma.automationJob.updateMany({ where: { status: 'RETRY_SCHEDULED' }, data: { runAt: new Date() } });
    await t.worker.drain();
    expect(portal.submissions).toHaveLength(sent);
  });
  it('stops when the form changed after it was prepared', async () => {
    const app = await ready();
    portal.setVariant('changed');
    const after = await submit(app.id);
    expect(after.attempts[0].status).toBe('BLOCKED');
    expect(after.reviewReasons[0]).toContain('changed');
    expect(portal.submissions).toHaveLength(0);
  });
  it('does not run again after a crash during sending', async () => {
    const app = await ready();
    await t.prisma.applicationSubmissionAttempt.create({ data: { applicationId: app.id, mode: 'ASSISTED', status: 'SUBMITTING', submitClickedAt: new Date() } });
    await t.prisma.automationJob.create({ data: { userId: await t.userId(), type: 'APPLICATION_AUTOMATION', idempotencyKey: `crash-${app.id}`, payload: { applicationId: app.id, action: 'submit', approvedByUser: true } } });
    await t.worker.drain();
    const after = await get(app.id);
    expect(after.attempts[0].status).toBe('UNCERTAIN');
    expect(after.status).toBe('PENDING_REVIEW');
    expect(portal.submissions).toHaveLength(0);
  });
  it('lets the database refuse a second open attempt', async () => {
    const app = await ready();
    const data = { applicationId: app.id, mode: 'ASSISTED' as const };
    await t.prisma.applicationSubmissionAttempt.create({ data });
    await expect(t.prisma.applicationSubmissionAttempt.create({ data })).rejects.toMatchObject({ code: 'P2002' });
  });
  it('holds the daily limit', async () => {
    await a.patch('/api/preferences').send({ maxApplicationsPerDay: 1 }).expect(200);
    const app = await ready();
    expect((await get(app.id)).automation.submitBlockedBy.join()).toContain('limit of 1');
    await a.patch('/api/preferences').send({ maxApplicationsPerDay: 50 }).expect(200);
  });
});

describe('automatic mode', () => {
  it('applies by itself only with consent, permission, a strong match and known answers', async () => {
    await answerAll(await prepare(await application()), true);
    await a.put('/api/preferences/automation-mode').send({ mode: 'AUTOMATIC', confirmAutomatic: true }).expect(200);
    await a.patch('/api/preferences').send({ autoApplyMinScore: 80 }).expect(200);
    const add = async (description: string) => {
      n += 1;
      return (await a.post('/api/jobs').send({ title: 'Backend Engineer', company: `Auto ${n}`, url: `${portal.url}/apply?job=${n}`, location: 'Bengaluru', description }).expect(201)).body.id as string;
    };
    const strong = await add('Node.js and PostgreSQL');
    const weak = await add('Node.js, Java, Kafka, Spark, Hadoop, Scala, Rust, AWS, Azure. 9+ years of experience');
    await t.worker.drain();
    const sent = await get((await a.get(`/api/jobs/${strong}`)).body.application.id);
    expect(sent.reviewReasons).toEqual([]);
    expect(sent.status).toBe('APPLIED');
    expect((await a.get(`/api/jobs/${weak}`)).body.application).toBeNull();
    expect(portal.submissions).toHaveLength(1);
  });
  it('stops at an unanswered personal question', async () => {
    await a.put('/api/preferences/automation-mode').send({ mode: 'AUTOMATIC', confirmAutomatic: true }).expect(200);
    const app = await prepare(await application());
    expect(app.status).toBe('PENDING_REVIEW');
    expect(portal.submissions).toHaveLength(0);
  });
});

it('suggests a follow-up after a quiet period, once', async () => {
  const id = await application();
  await a.post(`/api/applications/${id}/status`).send({ status: 'APPLIED' }).expect(200);
  const old = new Date(Date.now() - 12 * 86_400_000);
  await t.prisma.application.update({ where: { id }, data: { appliedAt: old } });
  await t.prisma.applicationHistory.updateMany({ where: { applicationId: id }, data: { createdAt: old } });
  for (const key of ['f1', 'f2']) await t.prisma.automationJob.create({ data: { userId: await t.userId(), type: 'FOLLOW_UP_SUGGESTIONS', idempotencyKey: key } });
  await t.worker.drain();
  expect((await get(id)).followUpDraft).toContain('Backend Engineer');
  expect(await t.prisma.notification.count({ where: { title: { startsWith: 'Follow up with' } } })).toBe(1);
});
