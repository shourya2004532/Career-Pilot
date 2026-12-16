import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMockAi, startMockPortal, MODEL } from '../../backend/test/helpers/mock-servers.js';
import resetDatabase, { testDatabaseUrl } from '../../backend/test/helpers/global-setup.js';

const backend = fileURLToPath(new URL('../../backend', import.meta.url));
const frontend = fileURLToPath(new URL('..', import.meta.url));
const API = 'http://localhost:3100';
export const ACCOUNT = { email: 'asha@example.com', password: 'correct horse battery 9', fullName: 'Asha Rao' };

async function waitFor(url: string): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${url} did not start. Build both packages first with "npm run build".`);
}

export default async function setup(): Promise<() => Promise<void>> {
  const cwd = process.cwd();
  process.chdir(backend);
  await resetDatabase();
  process.chdir(cwd);

  const [ai, portal, storage] = await Promise.all([startMockAi(), startMockPortal(), mkdtemp(path.join(os.tmpdir(), 'careerpilot-e2e-'))]);
  ai.respond((c) => {
    if (c.system.includes('Compare a candidate')) return { json: { results: [1, 2, 3].map((n) => ({ n, roleRelevance: 92, strengths: ['You already build APIs with Node.js'], weaknesses: ['Docker is not in your profile'], missingSkills: [], explanation: 'The work is close to what you do now.' })) } };
    if (c.system.includes('cover letter')) return { json: { letter: 'I build APIs with Node.js and PostgreSQL at Initrode. I would like to do the same work for your team.' } };
    if (c.system.includes('Answer job application')) return { json: { answers: [{ n: 1, personal: false, answer: 'I enjoy building APIs with Node.js, as I do at Initrode.' }] } };
    if (c.system.includes('connection test')) return { json: { ok: true } };
    if (c.system.includes('Extract facts')) return { status: 500 };
    return { json: {} };
  });
  process.env.PORTAL_URL = portal.url;

  const processes: ChildProcess[] = [];
  const start = (args: string[], dir: string, env: Record<string, string>) => {
    const p = spawn(process.execPath, args, { cwd: dir, env: { ...process.env, ...env }, stdio: process.env.E2E_LOGS ? 'inherit' : 'ignore' });
    processes.push(p);
  };
  start(['dist/main.js'], backend, {
    NODE_ENV: 'test', PORT: '3100', FRONTEND_URL: 'http://localhost:4173', BACKEND_URL: API, DATABASE_URL: testDatabaseUrl(), BOOTSTRAP_SECRET: 'e2e-bootstrap-secret-0123456789abcdef', JWT_SECRET: 'x'.repeat(40), JWT_REFRESH_SECRET: 'y'.repeat(40),
    TOKEN_ENCRYPTION_KEY: 'ab'.repeat(32), UPLOAD_STORAGE_PATH: storage, ALLOW_PRIVATE_NETWORK_TARGETS: 'true', AUTOMATION_ENABLED: 'true', AICREDITS_API_KEY: 'sk-test', AICREDITS_BASE_URL: ai.url, AICREDITS_MODEL: MODEL, AI_MAX_RETRIES: '0',
    CHROMIUM_EXECUTABLE_PATH: process.env.TEST_CHROMIUM_PATH ?? '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', GOOGLE_REDIRECT_URI: '', RATE_LIMIT_PER_MINUTE: '100000',
  });
  start([fileURLToPath(new URL('../../node_modules/vite/bin/vite.js', import.meta.url)), 'preview'], frontend, { DEV_BACKEND_URL: API });
  await Promise.all([waitFor(`${API}/api/health`), waitFor('http://localhost:4173/')]);
  const r = await fetch(`${API}/api/auth/bootstrap`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-bootstrap-secret': 'e2e-bootstrap-secret-0123456789abcdef' }, body: JSON.stringify(ACCOUNT) });
  if (!r.ok) throw new Error(`Bootstrap failed with HTTP ${r.status}`);

  return async () => {
    for (const p of processes) p.kill();
    await Promise.all([ai.close(), portal.close(), rm(storage, { recursive: true, force: true })]);
  };
}
