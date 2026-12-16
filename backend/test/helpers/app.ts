import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/bootstrap-app.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { SchedulerService } from '../../src/queue/scheduler.service.js';
import { WorkerService } from '../../src/queue/worker.service.js';
import { testDatabaseUrl } from './global-setup.js';

export const ORIGIN = 'http://localhost:5173';
export const SECRET = 'bootstrap-secret-for-tests-0123456789';
export const EMAIL = 'me@example.com';
export const PASSWORD = 'correct horse battery 9';

export interface TestApp {
  app: NestExpressApplication;
  prisma: PrismaService;
  worker: WorkerService;
  scheduler: SchedulerService;
  storage: string;
  /** A client that keeps cookies, like a browser. */
  agent(): ReturnType<typeof request.agent>;
  userId(): Promise<string>;
  close(): Promise<void>;
}

const TABLES = ['User', 'LoginAttempt', 'AuditLog', 'AIModelPricing', 'AIResponseCache'];

export async function startApp(env: Record<string, string> = {}, opts: { keepData?: boolean; storage?: string } = {}): Promise<TestApp> {
  const storage = opts.storage ?? (await mkdtemp(path.join(os.tmpdir(), 'careerpilot-test-')));
  for (const key of Object.keys(process.env)) if (/^(AI_|AICREDITS|GOOGLE|ADZUNA|AUTOMATION|LOGIN_|RATE_)/.test(key)) delete process.env[key];
  Object.assign(process.env, {
    NODE_ENV: 'test', PORT: '0', FRONTEND_URL: ORIGIN, BACKEND_URL: 'http://localhost:3000', DATABASE_URL: testDatabaseUrl(), BOOTSTRAP_SECRET: SECRET,
    JWT_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'b'.repeat(40), TOKEN_ENCRYPTION_KEY: 'ab'.repeat(32), UPLOAD_STORAGE_PATH: storage,
    WORKER_ENABLED: 'false', SCHEDULER_ENABLED: 'false', ALLOW_PRIVATE_NETWORK_TARGETS: 'true', RATE_LIMIT_PER_MINUTE: '100000',
    CHROMIUM_EXECUTABLE_PATH: process.env.TEST_CHROMIUM_PATH ?? '', ...env,
  });
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = module.createNestApplication<NestExpressApplication>({ logger: process.env.TEST_LOGS ? ['error', 'warn', 'log'] : false });
  configureApp(app);
  const prisma = app.get(PrismaService);
  if (!opts.keepData) {
    await prisma.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(', ')} CASCADE`);
    await prisma.appConfig.update({ where: { id: 1 }, data: { bootstrapCompletedAt: null } });
  }
  await app.init();
  return {
    app, prisma, storage, worker: app.get(WorkerService), scheduler: app.get(SchedulerService),
    agent: () => request.agent(app.getHttpServer()),
    userId: async () => (await prisma.user.findFirstOrThrow()).id,
    close: async () => {
      await app.close();
      if (!opts.storage) await rm(storage, { recursive: true, force: true });
    },
  };
}

type Agent = ReturnType<TestApp['agent']>;

export const bootstrap = (t: TestApp, body: object = { email: EMAIL, password: PASSWORD, fullName: 'Asha Rao' }, secret = SECRET) =>
  t.agent().post('/api/auth/bootstrap').set('x-bootstrap-secret', secret).send(body);

export async function login(t: TestApp): Promise<Agent> {
  if ((await t.prisma.user.count()) === 0) await bootstrap(t).expect(201);
  const agent = t.agent();
  await agent.post('/api/auth/login').send({ email: EMAIL, password: PASSWORD }).expect(200);
  return agent;
}

/** A profile with enough facts for matching, tailoring and forms. */
export async function seedProfile(a: Agent): Promise<void> {
  await a.patch('/api/profile').send({
    fullName: 'Asha Rao', email: EMAIL, phone: '+91 98765 43210', location: 'Bengaluru', headline: 'Backend engineer', summary: 'Backend engineer who builds APIs with Node.js and PostgreSQL.', yearsExperience: 3,
  }).expect(200);
  for (const name of ['Node.js', 'TypeScript', 'PostgreSQL']) await a.post('/api/profile/skills').send({ name }).expect(201);
  await a.post('/api/profile/experience').send({
    company: 'Initrode', title: 'Backend Engineer', startDate: '2023-06', isCurrent: true, highlights: ['Built a billing API in Node.js used by 40 teams', 'Cut PostgreSQL query time by 30%'],
  }).expect(201);
  await a.post('/api/profile/education').send({ institution: 'RV College of Engineering', degree: 'B.E.', fieldOfStudy: 'Computer Science', endDate: '2023' }).expect(201);
  await a.patch('/api/preferences').send({ roles: ['Backend Engineer'], locations: ['Bangalore', 'Remote'], salaryMin: 1200000 }).expect(200);
}
