import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../common/audit.service.js';
import { DomainError, notFound } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JobRegistry } from '../queue/job-registry.js';
import { QueueService } from '../queue/queue.service.js';
import { StorageService } from '../storage/storage.service.js';

const KEEP_DAYS = 7;

@Injectable()
export class DataManagementService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: JobRegistry,
    private readonly queue: QueueService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    this.registry.register('DATA_EXPORT', async ({ job }) => {
      const { exportId } = z.object({ exportId: z.uuid() }).parse(job.payload);
      const data = Buffer.from(JSON.stringify(await this.collect(job.userId), null, 2));
      const storageKey = await this.storage.put('exports', job.userId, 'json', data);
      const { count } = await this.prisma.dataExport.updateMany({ where: { id: exportId, userId: job.userId }, data: { status: 'COMPLETED', storageKey, sizeBytes: data.length } });
      if (!count) await this.storage.delete(storageKey);
      return { sizeBytes: data.length };
    });
  }

  /** Everything about the user except secrets: no password hash, session, OAuth token or storage path. */
  private async collect(userId: string) {
    const where = { userId };
    const [account, profile, preference, resumes, jobSources, jobs, applications, savedAnswers, sites, calendarEvents, emailEvents, aiUsage] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, timezone: true, createdAt: true } }),
      this.prisma.profile.findUnique({ where, include: { education: true, experience: true, skills: true, projects: true, certifications: true } }),
      this.prisma.jobPreference.findUnique({ where }),
      this.prisma.resume.findMany({ where, include: { versions: { omit: { storageKey: true } } } }),
      this.prisma.jobSource.findMany({ where }),
      this.prisma.job.findMany({ where, include: { match: true } }),
      this.prisma.application.findMany({ where, include: { history: true, questions: true, attempts: { omit: { screenshotKey: true } }, interviews: true } }),
      this.prisma.savedAnswer.findMany({ where }),
      this.prisma.automationHostPermission.findMany({ where }),
      this.prisma.calendarEvent.findMany({ where }),
      this.prisma.emailEvent.findMany({ where }),
      this.prisma.aIUsageRecord.findMany({ where }),
    ]);
    return { exportedAt: new Date(), account, profile, preference, resumes, jobSources, jobs, applications, savedAnswers, sites, calendarEvents, emailEvents, aiUsage };
  }

  list(userId: string) {
    return this.prisma.dataExport.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 10, omit: { storageKey: true } });
  }

  async start(userId: string) {
    const row = await this.prisma.dataExport.create({ data: { userId, expiresAt: new Date(Date.now() + KEEP_DAYS * 86_400_000) } });
    const job = await this.queue.enqueueUnlessOpen(row.id, { userId, type: 'DATA_EXPORT', payload: { exportId: row.id }, priority: 10 });
    await this.audit.record({ action: 'data.export_requested', userId });
    return { id: row.id, taskId: job.id };
  }

  async open(userId: string, id: string) {
    const row = await this.prisma.dataExport.findFirst({ where: { id, userId, status: 'COMPLETED', expiresAt: { gt: new Date() } } });
    if (!row?.storageKey) throw notFound('That export');
    return this.storage.stream(row.storageKey);
  }

  /** Removes the job search but keeps the account, profile, resumes, preferences and AI spending. */
  async deleteJobSearch(userId: string): Promise<{ jobs: number; applications: number; emails: number; events: number }> {
    if (await this.prisma.automationJob.count({ where: { userId, status: 'PROCESSING', type: 'APPLICATION_AUTOMATION' } })) {
      throw new DomainError('IN_PROGRESS', 'An application is being sent right now. Try again when it has finished.', 409);
    }
    const shots = await this.prisma.applicationSubmissionAttempt.findMany({ where: { application: { userId }, screenshotKey: { not: null } }, select: { screenshotKey: true } });
    const [, events, emails, applications, jobs] = await this.prisma.$transaction([
      this.prisma.automationJob.deleteMany({ where: { userId, status: { not: 'PROCESSING' } } }),
      this.prisma.calendarEvent.deleteMany({ where: { userId } }),
      this.prisma.emailEvent.deleteMany({ where: { userId } }),
      this.prisma.application.deleteMany({ where: { userId } }),
      this.prisma.job.deleteMany({ where: { userId } }),
      this.prisma.notification.deleteMany({ where: { userId } }),
      this.prisma.agentExecution.deleteMany({ where: { userId } }),
    ]);
    await Promise.all(shots.map((s) => this.storage.delete(s.screenshotKey!)));
    await this.audit.record({ action: 'data.job_search_deleted', userId, metadata: { jobs: jobs.count, applications: applications.count } });
    return { jobs: jobs.count, applications: applications.count, emails: emails.count, events: events.count };
  }
}
