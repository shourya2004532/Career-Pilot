import { Injectable, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { JobRegistry } from './job-registry.js';

const DAY = 86_400_000;

/** Daily cleanup. Every step can run twice without harm. */
@Injectable()
export class MaintenanceService implements OnModuleInit {
  constructor(
    private readonly registry: JobRegistry,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  onModuleInit(): void {
    this.registry.register('MAINTENANCE', async ({ job }) => {
      const now = Date.now();
      const ago = (days: number) => new Date(now - days * DAY);
      const temporaryFiles = await this.storage.cleanTemporary(DAY);
      const exports = await this.prisma.dataExport.findMany({ where: { userId: job.userId, expiresAt: { lt: new Date(now) } } });
      for (const e of exports) {
        if (e.storageKey) await this.storage.delete(e.storageKey);
        await this.prisma.dataExport.delete({ where: { id: e.id } });
      }
      const [sessions, attempts, cache, jobs, executions, notifications] = await this.prisma.$transaction([
        this.prisma.session.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date(now) } }, { revokedAt: { lt: ago(30) } }] } }),
        this.prisma.loginAttempt.deleteMany({ where: { createdAt: { lt: ago(30) } } }),
        this.prisma.aIResponseCache.deleteMany({ where: { expiresAt: { lt: new Date(now) } } }),
        this.prisma.automationJob.deleteMany({
          where: { userId: job.userId, status: { in: ['COMPLETED', 'CANCELLED', 'FAILED'] }, finishedAt: { lt: ago(60) } },
        }),
        this.prisma.agentExecution.deleteMany({ where: { userId: job.userId, startedAt: { lt: ago(90) } } }),
        this.prisma.notification.deleteMany({ where: { userId: job.userId, readAt: { lt: ago(60) } } }),
      ]);
      return {
        temporaryFiles, exports: exports.length, sessions: sessions.count, loginAttempts: attempts.count, cache: cache.count,
        jobs: jobs.count, executions: executions.count, notifications: notifications.count,
      };
    });
  }
}
