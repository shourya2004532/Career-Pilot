import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DomainError, notFound } from '../common/errors.js';
import type { AutomationJob, Prisma } from '../generated/prisma/client.js';
import type { QueueJobStatus, QueueJobType } from '../generated/prisma/enums.js';
import { isUniqueViolation, PrismaService } from '../prisma/prisma.service.js';

export interface EnqueueOptions {
  userId: string;
  type: QueueJobType;
  payload?: Prisma.InputJsonObject;
  priority?: number;
  runAt?: Date;
  maxAttempts?: number;
}

const OPEN: QueueJobStatus[] = ['PENDING', 'PROCESSING', 'RETRY_SCHEDULED'];

@Injectable()
export class QueueService {
  constructor(private readonly prisma: PrismaService) {}

  /** Adds a job once per key, ever. Used for scheduled slots. Returns null when the key already exists. */
  async enqueueOnce(idempotencyKey: string, o: EnqueueOptions): Promise<AutomationJob | null> {
    try {
      return await this.prisma.automationJob.create({ data: { ...this.data(o), idempotencyKey } });
    } catch (e) {
      if (isUniqueViolation(e)) return null;
      throw e;
    }
  }

  /** Adds a job unless one for the same subject is still open, in which case that one is returned. */
  async enqueueUnlessOpen(subject: string, o: EnqueueOptions): Promise<AutomationJob> {
    const prefix = `${o.type}:${subject}:`;
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${prefix}, 0))`;
      const open = await tx.automationJob.findFirst({
        where: { userId: o.userId, idempotencyKey: { startsWith: prefix }, status: { in: OPEN } },
      });
      return open ?? tx.automationJob.create({ data: { ...this.data(o), idempotencyKey: prefix + randomUUID() } });
    });
  }

  private data(o: EnqueueOptions) {
    return {
      userId: o.userId, type: o.type, payload: o.payload ?? {}, priority: o.priority ?? 0,
      runAt: o.runAt ?? new Date(), maxAttempts: o.maxAttempts ?? 3,
    };
  }

  async list(userId: string, status?: QueueJobStatus) {
    return this.prisma.automationJob.findMany({
      where: { userId, ...(status ? { status } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true, type: true, status: true, attempts: true, maxAttempts: true, runAt: true, waitingFor: true, lastError: true,
        createdAt: true, finishedAt: true, cancelRequested: true, result: true,
      },
    });
  }

  get(userId: string, id: string) {
    return this.prisma.automationJob.findFirst({ where: { id, userId } });
  }

  async cancel(userId: string, id: string): Promise<void> {
    const waiting = await this.prisma.automationJob.updateMany({
      where: { id, userId, status: { in: ['PENDING', 'RETRY_SCHEDULED'] } },
      data: { status: 'CANCELLED', finishedAt: new Date(), waitingFor: null },
    });
    if (waiting.count) return;
    const running = await this.prisma.automationJob.updateMany({
      where: { id, userId, status: 'PROCESSING' }, data: { cancelRequested: true },
    });
    if (!running.count) throw notFound('A task that can be cancelled');
  }

  /** Not offered for application submissions: those start again from the application page, after the checks there. */
  async retry(userId: string, id: string): Promise<void> {
    const job = await this.get(userId, id);
    if (!job) throw notFound('That task');
    if (job.type === 'APPLICATION_AUTOMATION') {
      throw new DomainError('RETRY_NOT_ALLOWED', 'Start this again from the application page, where the last result can be checked.', 409);
    }
    const { count } = await this.prisma.automationJob.updateMany({
      where: { id, userId, status: { in: ['FAILED', 'CANCELLED'] } },
      data: { status: 'PENDING', attempts: 0, runAt: new Date(), finishedAt: null, cancelRequested: false, waitingFor: null },
    });
    if (!count) throw new DomainError('RETRY_NOT_ALLOWED', 'Only failed or cancelled tasks can be retried.', 409);
  }

  /** Makes parked jobs runnable, for example after the AI budget was raised. */
  async release(userId: string, waitingFor: string): Promise<number> {
    const { count } = await this.prisma.automationJob.updateMany({
      where: { userId, status: 'RETRY_SCHEDULED', waitingFor }, data: { runAt: new Date(), waitingFor: null },
    });
    return count;
  }
}
