import 'dotenv/config';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

// Set before the modules load: a command-line run must not start processing jobs.
process.env.WORKER_ENABLED = 'false';
process.env.SCHEDULER_ENABLED = 'false';
const { AppModule } = await import('../app.module.js');
const { AuthService } = await import('../auth/auth.service.js');
const { bootstrapSchema, passwordSchema } = await import('../auth/auth.dto.js');
const { AuditService } = await import('../common/audit.service.js');
const { PrismaService } = await import('../prisma/prisma.service.js');

let muted = false;
const output = new Writable({ write: (chunk, _enc, done) => { if (!muted) process.stdout.write(chunk as Buffer); done(); } });
const reader = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
const lines = reader[Symbol.asyncIterator]();

/** Reads a line. Passwords are asked for here and never taken as arguments, which would stay in the shell history. */
async function ask(question: string, secret = false): Promise<string> {
  process.stdout.write(question);
  muted = secret;
  const next: IteratorResult<string, unknown> = await lines.next();
  muted = false;
  if (secret) process.stdout.write('\n');
  return next.done ? '' : next.value.trim();
}

async function newPassword(): Promise<string> {
  const password = await ask('New password (at least 12 characters): ', true);
  const checked = passwordSchema.safeParse(password);
  if (!checked.success) throw new Error(checked.error.issues[0]?.message);
  if ((await ask('Repeat the password: ', true)) !== password) throw new Error('The passwords do not match.');
  return password;
}

const command = process.argv[2];
const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
try {
  const auth = app.get(AuthService);
  const prisma = app.get(PrismaService);
  if (command === 'create-account') {
    if ((await prisma.user.count()) > 0) throw new Error('An account already exists. Use reset-password to recover it.');
    const email = await ask('Email: ');
    const fullName = await ask('Full name (optional): ');
    const dto = bootstrapSchema.parse({ email, fullName: fullName || undefined, password: await newPassword() });
    await auth.createFirstAccount(dto, { ip: 'command-line' });
    console.log(`Created the account ${dto.email.toLowerCase()}. No other account can be created.`);
  } else if (command === 'reset-password') {
    const user = await prisma.user.findFirst();
    if (!user) throw new Error('There is no account yet. Use create-account.');
    console.log(`Resetting the password for ${user.email}.`);
    await auth.setPassword(user.id, await newPassword());
    await app.get(AuditService).record({ action: 'password.reset_by_admin', userId: user.id, ip: 'command-line' });
    console.log('The password was changed and every session was ended.');
  } else if (command === 'status') {
    const [users, config, jobs] = await Promise.all([
      prisma.user.count(), prisma.appConfig.findUnique({ where: { id: 1 } }), prisma.automationJob.groupBy({ by: ['status'], _count: true }),
    ]);
    console.log(JSON.stringify({ accounts: users, mode: config?.appMode, bootstrapCompletedAt: config?.bootstrapCompletedAt, tasks: Object.fromEntries(jobs.map((j) => [j.status, j._count])) }, null, 2));
  } else {
    console.error('Usage: admin <create-account | reset-password | status>');
    process.exitCode = 1;
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  reader.close();
  await app.close();
  process.exit();
}
