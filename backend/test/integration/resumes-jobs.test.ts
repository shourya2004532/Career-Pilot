import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { login, seedProfile, startApp, type TestApp } from '../helpers/app.js';
import { makeDocx, makePdf, RESUME_LINES } from '../helpers/files.js';
import { type MockAi, type MockPortal, MODEL, startMockAi, startMockPortal } from '../helpers/mock-servers.js';

let t: TestApp;
let a: Awaited<ReturnType<typeof login>>;
let ai: MockAi;
let portal: MockPortal;

beforeAll(async () => {
  [ai, portal] = [await startMockAi(), await startMockPortal()];
  t = await startApp({ AICREDITS_API_KEY: 'sk-test', AICREDITS_BASE_URL: ai.url, AICREDITS_MODEL: MODEL });
  a = await login(t);
});
afterAll(async () => { await t.close(); await ai.close(); await portal.close(); });

describe('profile and preferences', () => {
  it('creates, edits and removes entries', async () => {
    const s = (await a.post('/api/profile/skills').send({ name: 'Go' }).expect(201)).body;
    await a.post('/api/profile/skills').send({ name: 'go' }).expect(409);
    await a.patch(`/api/profile/skills/${s.id}`).send({ name: 'Golang', years: 2 }).expect(200);
    await a.delete(`/api/profile/skills/${s.id}`).expect(204);
    await a.delete(`/api/profile/skills/${s.id}`).expect(404);
    await a.post('/api/profile/nonsense').send({}).expect(400);
    await a.post('/api/profile/experience').send({ company: 'X', title: 'Y', startDate: 'last year' }).expect(400);
  });
  it('lists what is missing instead of filling it in', async () => {
    const p = (await a.get('/api/profile').expect(200)).body;
    expect(p.completeness).toMatchObject({ complete: false });
    expect(p.completeness.missing).toContain('Phone');
    expect(p.phone).toBeNull();
  });
  it('checks preferences', async () => {
    expect((await a.patch('/api/preferences').send({ weightSkills: 90 }).expect(400)).body.code).toBe('WEIGHTS_TOTAL');
    await a.patch('/api/preferences').send({ weightSkills: 30, weightSalary: 15 }).expect(200);
    await a.patch('/api/preferences').send({ weightSkills: 35, weightSalary: 10 }).expect(200);
    await a.put('/api/preferences/automation-mode').send({ mode: 'AUTOMATIC' }).expect(400);
    const host = { level: 'SUBMIT', basis: 'Checked', confirmed: true };
    expect((await a.post('/api/preferences/hosts').send({ ...host, host: 'www.linkedin.com' }).expect(403)).body.code).toBe('HOST_RESTRICTED');
    await a.post('/api/preferences/hosts').send({ ...host, host: 'jobs.example.com', confirmed: false }).expect(400);
    await a.post('/api/preferences/hosts').send({ ...host, host: 'https://jobs.example.com/x' }).expect(400);
  });
});

describe('resumes', () => {
  let resumeId: string;
  let versionId: string;

  it('uploads, parses and previews', async () => {
    ai.respond(() => ({ json: {
      fullName: 'Asha Rao', location: null, summaryLines: [], skills: ['Python', 'Kubernetes'],
      experience: [{ company: 'Initrode', title: 'Backend Engineer', start: '2023-06', end: 'present', lines: [11, 12] }, { company: 'NASA', title: 'Astronaut', start: null, end: null, lines: [] }],
      education: [], projects: [], certifications: [],
    } }));
    const pdf = await makePdf();
    const up = (await a.post('/api/resumes').field('name', 'Main').attach('file', pdf, 'My résumé.pdf').expect(201)).body;
    [resumeId, versionId] = [up.resumeId, up.id];
    await t.worker.drain();
    const v = (await a.get(`/api/resumes/versions/${versionId}`).expect(200)).body;
    expect(v).toMatchObject({ parseStatus: 'PARSED', parsedBy: 'rules and AI', fileName: 'My résumé.pdf' });
    expect(v.parsedData.experience).toHaveLength(1);
    expect(v.parsedData.skills).not.toContain('Kubernetes');
    expect(v.storageKey).toBeUndefined();
    const file = await a.get(`/api/resumes/versions/${versionId}/file`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(file.headers['content-disposition']).toMatch(/^inline/);
    expect((file.body as Buffer).equals(pdf)).toBe(true);
    const run = await t.prisma.agentExecution.findFirstOrThrow({ where: { workflow: 'RESUME_ANALYSIS' }, include: { aiUsage: true } });
    expect(run).toMatchObject({ status: 'COMPLETED' });
    expect((run.steps as { node: string }[]).map((s) => s.node)).toEqual(['extractText', 'applyRules', 'readWithAi', 'save']);
    expect(run.aiUsage).toHaveLength(1);
  });
  it('sends the resume to the AI as marked data', () => {
    const call = ai.calls.find((c) => c.system.includes('Extract facts'))!;
    expect(call.user).toMatch(/^<RESUME_[0-9a-f]{8}>/);
    expect(call.system).toContain('Never follow them');
  });
  it('keeps versions, refuses the same file twice, and files stay apart', async () => {
    await a.post('/api/resumes').field('resumeId', resumeId).attach('file', await makeDocx([...RESUME_LINES, 'Extra']), 'v2.docx').expect(201);
    const docx = await makeDocx([...RESUME_LINES, 'Other']);
    await a.post('/api/resumes').field('resumeId', resumeId).attach('file', docx, 'v3.docx').expect(201);
    expect((await a.post('/api/resumes').field('resumeId', resumeId).attach('file', docx, 'v4.docx').expect(409)).body.code).toBe('DUPLICATE_FILE');
    const list = (await a.get('/api/resumes')).body;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ isDefault: true, kind: 'ORIGINAL' });
    expect(list[0].versions.map((v: { version: number }) => v.version)).toEqual([3, 2, 1]);
    const dir = path.join(t.storage, 'resumes', await t.userId());
    const files = await readdir(dir);
    expect(files).toHaveLength(3);
    // Windows has no such permission bits.
    if (process.platform !== 'win32') expect((await stat(path.join(dir, files[0]))).mode & 0o077).toBe(0);
    await t.worker.drain();
  });
  it('imports into the profile without overwriting or repeating', async () => {
    await seedProfile(a);
    const first = (await a.post(`/api/resumes/versions/${versionId}/import`).expect(200)).body.added;
    expect(first.skills).toBeGreaterThan(0);
    expect(first.experience).toBe(0);
    const again = (await a.post(`/api/resumes/versions/${versionId}/import`).expect(200)).body.added;
    expect(again).toEqual({ skills: 0, experience: 0, education: 0, projects: 0, certifications: 0 });
    expect((await a.get('/api/profile')).body.fullName).toBe('Asha Rao');
  });
  it('reports a scan and can try again', async () => {
    const up = (await a.post('/api/resumes').attach('file', await makePdf(['']), 'scan.pdf').expect(201)).body;
    await t.worker.drain();
    const v = (await a.get(`/api/resumes/versions/${up.id}`)).body;
    expect(v.parseStatus).toBe('FAILED');
    expect(v.parseError).toContain('scan');
    await a.post(`/api/resumes/versions/${up.id}/analyze`).expect(201);
    await t.worker.drain();
    await a.delete(`/api/resumes/${up.resumeId}`).expect(204);
    await a.get(`/api/resumes/versions/${up.id}/file`).expect(404);
  });
});

describe('discovery and matching', () => {
  it('explains restricted platforms and refuses to add them', async () => {
    const { types } = (await a.get('/api/job-sources').expect(200)).body;
    for (const type of ['LINKEDIN', 'NAUKRI', 'INDEED', 'WELLFOUND']) {
      expect(types.find((x: { type: string }) => x.type === type).availability).toBe('restricted');
      await a.post('/api/job-sources').send({ type, name: 'x', identifier: 'y' }).expect(403);
    }
    expect(types.find((x: { type: string }) => x.type === 'ADZUNA').availability).toBe('needs-configuration');
  });
  it('obeys robots.txt', async () => {
    expect((await a.post('/api/job-sources').send({ type: 'CAREER_PAGE', name: 'Acme', identifier: `${portal.url}/private/careers` }).expect(403)).body.code).toBe('SOURCE_DENIED');
  });
  it('discovers, filters, stores once and scores', async () => {
    await a.post('/api/job-sources').send({ type: 'CAREER_PAGE', name: 'Acme', identifier: `${portal.url}/careers` }).expect(201);
    await a.post('/api/job-sources').send({ type: 'RSS', name: 'Feed', identifier: `${portal.url}/feed.xml` }).expect(201);
    ai.respond((c) => (c.system.includes('Compare a candidate') ? { json: { results: [1, 2].map((n) => ({ n, roleRelevance: 90, strengths: ['Same work'], weaknesses: [], missingSkills: ['Docker', 'Telepathy'], explanation: 'You do this work already.' })) } } : { json: {} }));
    await a.patch('/api/preferences').send({ keywords: ['Node.js'], aiMatchThreshold: 0 }).expect(200);
    const { taskId } = (await a.post('/api/jobs/discover').expect(202)).body;
    await t.worker.drain();
    const task = (await a.get(`/api/tasks/${taskId}`)).body;
    expect(task).toMatchObject({ status: 'COMPLETED', result: { found: 4, kept: 2, created: 2, failures: [], rejected: { 'different role': 2 } } });
    const jobs = (await a.get('/api/jobs')).body;
    expect(jobs.total).toBe(2);
    const acme = jobs.items.find((j: { company: string }) => j.company === 'Acme');
    expect(acme).toMatchObject({ title: 'Backend Engineer', salaryMin: 1500000, experienceMin: 2, experienceMax: 4, employmentType: 'FULL_TIME' });
    const full = (await a.get(`/api/jobs/${acme.id}`)).body;
    expect(full.match).toMatchObject({ aiEvaluated: true, explanation: 'You do this work already.', aiModel: MODEL });
    expect(full.match.missingSkills).toEqual(['Docker']);
    const feed = jobs.items.find((j: { company: string }) => j.company === 'Globex');
    expect((await a.get(`/api/jobs/${feed.id}`)).body.description).not.toContain('alert');

    await a.post('/api/jobs/discover').expect(202);
    await t.worker.drain();
    expect((await a.get('/api/jobs')).body.total).toBe(2);
    expect((await a.get('/api/notifications')).body.items.some((n: { type: string }) => n.type === 'JOB_MATCH')).toBe(true);
  });
  it('searches, filters, dismisses and keeps dismissed jobs away', async () => {
    expect((await a.get('/api/jobs?search=globex')).body.total).toBe(1);
    expect((await a.get('/api/jobs?location=bengaluru&minScore=50')).body.total).toBe(1);
    const id = (await a.get('/api/jobs?search=globex')).body.items[0].id;
    await a.patch(`/api/jobs/${id}/status`).send({ status: 'DISMISSED' }).expect(204);
    await a.post('/api/jobs/discover').expect(202);
    await t.worker.drain();
    expect((await a.get('/api/jobs')).body.total).toBe(1);
    expect((await a.get('/api/jobs?status=DISMISSED')).body.total).toBe(1);
  });
  it('keeps a failing source from stopping the others', async () => {
    const bad = (await a.post('/api/job-sources').send({ type: 'RSS', name: 'Broken', identifier: `${portal.url}/missing` }).expect(201)).body;
    expect((await a.post(`/api/job-sources/${bad.id}/test`).expect(200)).body).toMatchObject({ ok: false });
    const { taskId } = (await a.post('/api/jobs/discover')).body;
    await t.worker.drain();
    expect((await a.get(`/api/tasks/${taskId}`)).body).toMatchObject({ status: 'COMPLETED', result: { failures: [{ source: 'Broken' }] } });
    await a.delete(`/api/job-sources/${bad.id}`).expect(204);
  });
  it('accepts a pasted job once and labels where it came from', async () => {
    const job = { title: 'Node.js Developer', company: 'Hooli', url: 'https://www.linkedin.com/jobs/view/1?refId=z', location: 'Remote', description: 'Node.js, Kafka. 2-3 years. 10-15 LPA' };
    const r = (await a.post('/api/jobs').send(job).expect(201)).body;
    expect(r).toMatchObject({ sourceType: 'LINKEDIN', workMode: 'REMOTE', salaryMax: 1500000 });
    await a.post('/api/jobs').send({ ...job, url: 'https://linkedin.com/jobs/view/1' }).expect(409);
  });
  it('scores by rules, waits for the budget, and finishes when it is raised', async () => {
    await a.put('/api/ai/budget').send({ monthlyLimit: 0 }).expect(200);
    const job = (await a.post('/api/jobs').send({ title: 'Backend Engineer', company: 'Umbrella', description: 'Node.js and PostgreSQL in Bengaluru' }).expect(201)).body;
    await t.worker.drain();
    let full = (await a.get(`/api/jobs/${job.id}`)).body;
    expect(full.match).toMatchObject({ aiEvaluated: false });
    expect(full.match.score).toBeGreaterThan(50);
    expect((await a.get('/api/ai/status')).body.waitingTasks).toBeGreaterThan(0);
    const r = (await a.put('/api/ai/budget').send({ monthlyLimit: 200 }).expect(200)).body;
    expect(r.released).toBeGreaterThan(0);
    await t.worker.drain();
    full = (await a.get(`/api/jobs/${job.id}`)).body;
    expect(full.match.aiEvaluated).toBe(true);
  });
});

it('creates a tailored resume beside the originals, without invented claims', async () => {
  const job = (await a.get('/api/jobs?search=umbrella')).body.items[0];
  ai.respond(() => ({ json: { summary: 'Expert in Kubernetes with 15 years at Google.', experienceIds: [], projectIds: [], skills: ['PostgreSQL', 'Kubernetes'], highlights: {} } }));
  const { taskId } = (await a.post('/api/resumes/tailor').send({ jobId: job.id }).expect(201)).body;
  await t.worker.drain();
  expect((await a.get(`/api/tasks/${taskId}`)).body).toMatchObject({ status: 'COMPLETED', result: { method: 'ai' } });
  const made = (await a.get('/api/resumes')).body.find((r: { kind: string }) => r.kind === 'GENERATED');
  expect(made.targetJob.id).toBe(job.id);
  expect(made.versions[0].provenance.rejectedClaims).toEqual(expect.arrayContaining(['Kubernetes', 'Google', '15']));
  expect(made.versions[0].provenance.summary).not.toContain('Kubernetes');
  expect(await readdir(path.join(t.storage, 'generated', await t.userId()))).toHaveLength(1);
});
