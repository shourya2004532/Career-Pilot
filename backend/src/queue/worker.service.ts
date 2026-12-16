import { type BeforeApplicationShutdown, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ENV, type Env } from '../common/env.js';
import { errorMessage, JobCancelledError, JobDeferredError, PermanentJobError } from '../common/errors.js';
import type { AutomationJob, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JobRegistry } from './job-registry.js';

const LEASE_SECONDS = 90;
const HEARTBEAT_MS = 20_000;
const POLL_MS = 2_000;
const STALE_CHECK_MS = 30_000;
const SHUTDOWN_GRACE_MS = 20_000;

export function backoffMs(attempt: number, random = Math.random()): number {
  return Math.round(Math.min(3_600_000, 30_000 * 4 ** (attempt - 1)) * (0.8 + random * 0.4));
}

class ShutdownError extends Error {}

/**
 * Runs jobs from the AutomationJob table. The timers here only decide when to look;
 * everything that must survive a restart is in the table.
 */
@Injectable()
export class WorkerService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Worker');
  private readonly workerId = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  private readonly running = new Map<string, { abort: AbortController; done: Promise<void>; type: string }>();
  private timer?: NodeJS.Timeout;
  private stopping = false;
  private lastStaleCheck = 0;
  private lastPollAt: Date | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: JobRegistry,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.WORKER_ENABLED) {
      this.logger.log(`Worker ${this.workerId} started`);
      this.schedule(0);
    }
  }

  status() {
    return { enabled: this.env.WORKER_ENABLED, running: this.running.size, lastPollAt: this.lastPollAt };
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.stopping = true;
    clearTimeout(this.timer);
    if (!this.running.size) return;
    this.logger.log(`Waiting for ${this.running.size} running task(s)`);
    for (const r of this.running.values()) r.abort.abort(new ShutdownError('Shutting down'));
    await Promise.race([
      Promise.allSettled([...this.running.values()].map((r) => r.done)),
      new Promise((resolve) => setTimeout(resolve, SHUTDOWN_GRACE_MS)),
    ]);
  }

  private schedule(ms: number): void {
    if (this.stopping) return;
    this.timer = setTimeout(() => void this.poll(), ms);
  }

  private async poll(): Promise<void> {
    let found = false;
    try {
      this.lastPollAt = new Date();
      if (Date.now() - this.lastStaleCheck > STALE_CHECK_MS) {
        this.lastStaleCheck = Date.now();
        await this.recoverStale();
      }
      while (!this.stopping && this.running.size < this.env.WORKER_CONCURRENCY) {
        const job = await this.claim();
        if (!job) break;
        found = true;
        this.start(job);
      }
    } catch (e) {
      this.logger.error(`Polling failed: ${errorMessage(e)}`);
    }
    this.schedule(found ? 200 : POLL_MS);
  }

  /** Runs everything that is due, then returns. Used by tests and by the one-shot command. */
  async drain(limit = 200): Promise<number> {
    let n = 0;
    while (n < limit) {
      const job = await this.claim();
      if (!job) return n;
      this.start(job);
      await this.running.get(job.id)?.done;
      n += 1;
    }
    return n;
  }

  /** SKIP LOCKED lets several workers claim at the same time without ever taking the same row. */
  private async claim(): Promise<AutomationJob | null> {
    const browsers = [...this.running.values()].filter((r) => r.type === 'APPLICATION_AUTOMATION').length;
    const skip = browsers >= this.env.MAX_BROWSER_CONCURRENCY ? 'APPLICATION_AUTOMATION' : '';
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE "AutomationJob" SET
        "status" = 'PROCESSING', "lockedBy" = ${this.workerId}, "attempts" = "attempts" + 1, "waitingFor" = NULL,
        "leaseExpiresAt" = timezone('utc', now()) + make_interval(secs => ${LEASE_SECONDS}::int),
        "updatedAt" = timezone('utc', now())
      WHERE "id" = (
        SELECT "id" FROM "AutomationJob"
        WHERE "status" IN ('PENDING', 'RETRY_SCHEDULED') AND "runAt" <= timezone('utc', now()) AND "type"::text <> ${skip}
        ORDER BY "priority" DESC, "runAt" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING "id"`;
    const id = rows[0]?.id;
    return id ? this.prisma.automationJob.findUnique({ where: { id } }) : null;
  }

  /** A crashed worker stops renewing its lease. Its jobs go back to the queue, or fail if they are out of attempts. */
  async recoverStale(): Promise<number> {
    const requeued = await this.prisma.$executeRaw`
      UPDATE "AutomationJob" SET
        "status" = (CASE WHEN "attempts" >= "maxAttempts" THEN 'FAILED' ELSE 'RETRY_SCHEDULED' END)::"QueueJobStatus",
        "finishedAt" = CASE WHEN "attempts" >= "maxAttempts" THEN timezone('utc', now()) END,
        "runAt" = timezone('utc', now()), "lockedBy" = NULL, "leaseExpiresAt" = NULL,
        "lastError" = 'The worker stopped while running this task', "updatedAt" = timezone('utc', now())
      WHERE "status" = 'PROCESSING' AND "leaseExpiresAt" < timezone('utc', now())`;
    if (requeued) this.logger.warn(`Recovered ${requeued} stale task(s)`);
    return requeued;
  }

  private start(job: AutomationJob): void {
    const abort = new AbortController();
    const done = this.run(job, abort).finally(() => this.running.delete(job.id));
    this.running.set(job.id, { abort, done, type: job.type });
  }

  private async run(job: AutomationJob, abort: AbortController): Promise<void> {
    const beat = setInterval(() => void this.heartbeat(job.id, abort), HEARTBEAT_MS);
    const started = Date.now();
    try {
      const handler = this.registry.get(job.type);
      if (!handler) throw new PermanentJobError(`No handler for ${job.type}`);
      const result = await handler({ job, signal: abort.signal });
      await this.finish(job.id, { status: 'COMPLETED', result: result ?? {}, finishedAt: new Date(), lastError: null });
      this.logger.log(`${job.type} ${job.id} completed in ${Date.now() - started} ms`);
    } catch (e) {
      await this.handleFailure(job, abort.signal.aborted ? (abort.signal.reason as unknown) : e).catch((inner: unknown) =>
        // The lease runs out and recovery picks the job up.
        this.logger.error(`Could not record the failure of ${job.id}: ${errorMessage(inner)}`),
      );
    } finally {
      clearInterval(beat);
    }
  }

  private async handleFailure(job: AutomationJob, e: unknown): Promise<void> {
    if (e instanceof ShutdownError) {
      await this.finish(job.id, { status: 'PENDING', attempts: { decrement: 1 } });
      return;
    }
    if (e instanceof JobCancelledError) {
      await this.finish(job.id, { status: 'CANCELLED', finishedAt: new Date() });
      return;
    }
    if (e instanceof JobDeferredError) {
      await this.finish(job.id, {
        status: 'RETRY_SCHEDULED', attempts: { decrement: 1 }, runAt: e.resumeAt, waitingFor: e.waitingFor, lastError: e.message,
      });
      return;
    }
    const final = e instanceof PermanentJobError || job.attempts >= job.maxAttempts;
    this.logger.warn(`${job.type} ${job.id} failed (attempt ${job.attempts}/${job.maxAttempts}): ${errorMessage(e)}`);
    await this.finish(job.id, {
      status: final ? 'FAILED' : 'RETRY_SCHEDULED',
      lastError: errorMessage(e),
      ...(final ? { finishedAt: new Date() } : { runAt: new Date(Date.now() + backoffMs(job.attempts)) }),
    });
  }

  /** Writes only while this worker still owns the job. */
  private async finish(id: string, data: Prisma.AutomationJobUpdateManyMutationInput): Promise<void> {
    await this.prisma.automationJob.updateMany({
      where: { id, lockedBy: this.workerId, status: 'PROCESSING' }, data: { ...data, lockedBy: null, leaseExpiresAt: null },
    });
  }

  private async heartbeat(id: string, abort: AbortController): Promise<void> {
    try {
      const rows = await this.prisma.$queryRaw<{ cancelRequested: boolean }[]>`
        UPDATE "AutomationJob" SET "leaseExpiresAt" = timezone('utc', now()) + make_interval(secs => ${LEASE_SECONDS}::int)
        WHERE "id" = ${id}::uuid AND "lockedBy" = ${this.workerId} AND "status" = 'PROCESSING'
        RETURNING "cancelRequested"`;
      if (!rows[0]) abort.abort(new Error('The lease was lost'));
      else if (rows[0].cancelRequested) abort.abort(new JobCancelledError());
    } catch (e) {
      this.logger.warn(`Heartbeat failed for ${id}: ${errorMessage(e)}`);
    }
  }
}
