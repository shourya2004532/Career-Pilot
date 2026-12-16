import { afterEach, beforeEach, expect, it } from 'vitest';
import { JobDeferredError, PermanentJobError } from '../../src/common/errors.js';
import { JobRegistry, type JobHandler } from '../../src/queue/job-registry.js';
import { QueueService } from '../../src/queue/queue.service.js';
import { bootstrap, login, startApp, type TestApp } from '../helpers/app.js';

let t: TestApp;
let queue: QueueService;
let userId: string;
/** Replaces the real maintenance handler, so the tests control what a job does. */
const setHandler = (app: TestApp, fn: JobHandler) => {
  const registry: unknown = app.app.get(JobRegistry);
  (registry as { handlers: Map<string, JobHandler> }).handlers.set('MAINTENANCE', fn);
};
const handle = (fn: JobHandler) => setHandler(t, fn);
const add = (key: string, over = {}) => queue.enqueueOnce(key, { userId, type: 'MAINTENANCE', ...over });
const row = (key: string) => t.prisma.automationJob.findUniqueOrThrow({ where: { idempotencyKey: key } });

beforeEach(async () => {
  t = await startApp();
  await bootstrap(t).expect(201);
  userId = await t.userId();
  queue = t.app.get(QueueService);
});
afterEach(() => t.close());

it('stores one job per key and one open job per subject', async () => {
  const all = await Promise.all([1, 2, 3].map(() => add('k')));
  expect(all.filter(Boolean)).toHaveLength(1);
  const open = await Promise.all([1, 2, 3].map(() => queue.enqueueUnlessOpen('s', { userId, type: 'MAINTENANCE' })));
  expect(new Set(open.map((j) => j.id)).size).toBe(1);
  handle(async () => ({}));
  await t.worker.drain();
  expect((await queue.enqueueUnlessOpen('s', { userId, type: 'MAINTENANCE' })).id).not.toBe(open[0].id);
});
it('runs by priority, and not before the planned time', async () => {
  const seen: string[] = [];
  handle(async ({ job }) => { seen.push(job.idempotencyKey); });
  await add('low');
  await add('high', { priority: 5 });
  await add('later', { runAt: new Date(Date.now() + 60_000), priority: 9 });
  await t.worker.drain();
  expect(seen).toEqual(['high', 'low']);
  expect((await row('later')).status).toBe('PENDING');
});
it('retries with a growing delay and then gives up', async () => {
  handle(async () => { throw new Error('boom'); });
  await add('r', { maxAttempts: 2 });
  await t.worker.drain();
  let r = await row('r');
  expect(r).toMatchObject({ status: 'RETRY_SCHEDULED', attempts: 1, lastError: 'boom' });
  expect(r.runAt.getTime()).toBeGreaterThan(Date.now() + 20_000);
  await t.prisma.automationJob.update({ where: { id: r.id }, data: { runAt: new Date() } });
  await t.worker.drain();
  r = await row('r');
  expect(r).toMatchObject({ status: 'FAILED', attempts: 2 });
});
it('does not retry when that cannot help, and parks jobs without using attempts', async () => {
  handle(async () => { throw new PermanentJobError('no'); });
  await add('p');
  await t.worker.drain();
  expect((await row('p')).status).toBe('FAILED');
  handle(async () => { throw new JobDeferredError('AI_BUDGET', new Date(Date.now() + 86_400_000), 'waiting'); });
  await add('d');
  await t.worker.drain();
  expect(await row('d')).toMatchObject({ status: 'RETRY_SCHEDULED', attempts: 0, waitingFor: 'AI_BUDGET' });
  handle(async () => ({ done: true }));
  expect(await queue.release(userId, 'AI_BUDGET')).toBe(1);
  await t.worker.drain();
  expect(await row('d')).toMatchObject({ status: 'COMPLETED', result: { done: true } });
});
it('lets two workers share the queue without running a job twice', async () => {
  const second = await startApp({}, { keepData: true });
  const runs: string[] = [];
  const slow: JobHandler = async ({ job }) => { runs.push(job.id); await new Promise((r) => setTimeout(r, 5)); };
  handle(slow);
  setHandler(second, slow);
  for (let i = 0; i < 20; i += 1) await add(`j${i}`);
  await Promise.all([t.worker.drain(), second.worker.drain()]);
  expect(runs).toHaveLength(20);
  expect(new Set(runs).size).toBe(20);
  await second.close();
});
it('keeps pending jobs over a restart and recovers the ones a crash left behind', async () => {
  await add('pending');
  await add('crashed');
  await t.prisma.automationJob.update({ where: { idempotencyKey: 'crashed' }, data: { status: 'PROCESSING', attempts: 1, lockedBy: 'dead-worker', leaseExpiresAt: new Date(Date.now() - 1000) } });
  await add('alive');
  await t.prisma.automationJob.update({ where: { idempotencyKey: 'alive' }, data: { status: 'PROCESSING', attempts: 1, lockedBy: 'other', leaseExpiresAt: new Date(Date.now() + 60_000) } });
  await t.close();
  t = await startApp({}, { keepData: true });
  handle(async () => ({}));
  expect(await t.worker.recoverStale()).toBe(1);
  await t.worker.drain();
  expect((await row('pending')).status).toBe('COMPLETED');
  expect((await row('crashed')).status).toBe('COMPLETED');
  expect((await row('alive')).status).toBe('PROCESSING');
});
it('gives a running job back to the queue on shutdown', async () => {
  let started!: () => void;
  const running = new Promise<void>((r) => { started = r; });
  handle(({ signal }) => new Promise((_, reject) => { started(); signal.addEventListener('abort', () => reject(new Error('aborted'))); }));
  await add('x');
  const drained = t.worker.drain(1);
  await running;
  await t.worker.beforeApplicationShutdown();
  await drained;
  expect(await row('x')).toMatchObject({ status: 'PENDING', attempts: 0, lockedBy: null });
});
it('polls by itself when the worker is on', async () => {
  const live = await startApp({ WORKER_ENABLED: 'true' }, { keepData: true });
  setHandler(live, async () => ({}));
  await add('auto');
  for (let i = 0; i < 40 && (await row('auto')).status !== 'COMPLETED'; i += 1) await new Promise((r) => setTimeout(r, 100));
  expect((await row('auto')).status).toBe('COMPLETED');
  await live.close();
});
it('creates each scheduled job once per period, also with two schedulers', async () => {
  const a = await login(t);
  await t.prisma.jobSource.create({ data: { userId, type: 'GREENHOUSE', name: 'Acme', identifier: 'acme' } });
  const now = new Date();
  await Promise.all([t.scheduler.tick(now), t.scheduler.tick(now)]);
  await t.scheduler.tick(now);
  const types = (await t.prisma.automationJob.findMany()).map((j) => j.type).sort();
  expect(types).toEqual(['FOLLOW_UP_SUGGESTIONS', 'JOB_DISCOVERY', 'MAINTENANCE']);
  await t.scheduler.tick(new Date(now.getTime() + 13 * 3_600_000));
  expect(await t.prisma.automationJob.count({ where: { type: 'JOB_DISCOVERY' } })).toBe(2);
  expect((await a.get('/api/tasks')).body.length).toBeGreaterThanOrEqual(4);
});
it('cancels and retries through the API, but never repeats a submission that way', async () => {
  const a = await login(t);
  const job = (await add('c'))!;
  await a.post(`/api/tasks/${job.id}/cancel`).expect(204);
  expect((await row('c')).status).toBe('CANCELLED');
  await a.post(`/api/tasks/${job.id}/retry`).expect(204);
  expect((await row('c')).status).toBe('PENDING');
  const submit = await t.prisma.automationJob.create({ data: { userId, type: 'APPLICATION_AUTOMATION', status: 'FAILED', idempotencyKey: 's' } });
  await a.post(`/api/tasks/${submit.id}/retry`).expect(409);
});
it('cleans up old records', async () => {
  const old = new Date(Date.now() - 200 * 86_400_000);
  await t.prisma.loginAttempt.create({ data: { keyHash: 'x', success: false, createdAt: old } });
  await t.prisma.session.create({ data: { userId, refreshTokenHash: 'x', expiresAt: old } });
  await add('m');
  await t.worker.drain();
  expect((await row('m')).status).toBe('COMPLETED');
  expect(await t.prisma.loginAttempt.count({ where: { keyHash: 'x' } })).toBe(0);
  expect(await t.prisma.session.count({ where: { refreshTokenHash: 'x' } })).toBe(0);
});
