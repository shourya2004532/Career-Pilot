import { Injectable } from '@nestjs/common';
import { sha256 } from '../common/crypto.service.js';
import { DomainError, notFound } from '../common/errors.js';
import { normalizeUrl } from '../common/text.js';
import type { Prisma } from '../generated/prisma/client.js';
import { restrictedPlatform } from '../automation/host-policy.js';
import { parseEmploymentType, parseSalary, parseWorkMode } from '../job-sources/job-facts.js';
import { MatchingService } from '../matching/matching.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QueueService } from '../queue/queue.service.js';
import { JobIngestService } from './job-ingest.service.js';
import type { JobQuery, ManualJobDto } from './jobs.dto.js';

const MANUAL_TYPES = { LinkedIn: 'LINKEDIN', Naukri: 'NAUKRI', Indeed: 'INDEED', Wellfound: 'WELLFOUND' } as const;

@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ingest: JobIngestService,
    private readonly matching: MatchingService,
    private readonly queue: QueueService,
  ) {}

  async list(userId: string, q: JobQuery) {
    const contains = (value: string) => ({ contains: value, mode: 'insensitive' as const });
    const where: Prisma.JobWhereInput = {
      userId, status: q.status, sourceType: q.source, workMode: q.workMode, employmentType: q.employmentType,
      ...(q.location ? { location: contains(q.location) } : {}),
      ...(q.minScore !== undefined ? { match: { score: { gte: q.minScore } } } : {}),
      ...(q.saved ? { application: q.saved === 'true' ? { isNot: null } : { is: null } } : {}),
      ...(q.search ? { OR: [{ title: contains(q.search) }, { company: contains(q.search) }, { description: contains(q.search) }] } : {}),
    };
    const orderBy: Prisma.JobOrderByWithRelationInput[] =
      q.sort === 'newest' ? [{ firstSeenAt: 'desc' }, { id: 'asc' }]
        : q.sort === 'posted' ? [{ postedAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }]
          : [{ match: { score: 'desc' } }, { firstSeenAt: 'desc' }, { id: 'asc' }];
    const [rows, total] = await Promise.all([
      this.prisma.job.findMany({
        where, orderBy, skip: (q.page - 1) * q.pageSize, take: q.pageSize, omit: { description: true, fingerprint: true, normalizedUrl: true },
        include: { match: { select: { score: true, aiEvaluated: true, explanation: true } }, application: { select: { id: true, status: true } } },
      }),
      this.prisma.job.count({ where }),
    ]);
    return { items: rows, total, page: q.page, pageSize: q.pageSize };
  }

  async get(userId: string, id: string) {
    const job = await this.prisma.job.findFirst({
      where: { id, userId }, omit: { fingerprint: true, normalizedUrl: true },
      include: { match: true, application: { select: { id: true, status: true } }, source: { select: { name: true } } },
    });
    if (!job) throw notFound('That job');
    return job;
  }

  async addManually(userId: string, dto: ManualJobDto) {
    const platform = dto.url ? restrictedPlatform(new URL(dto.url).hostname) : null;
    const type = (platform && MANUAL_TYPES[platform.name as keyof typeof MANUAL_TYPES]) || 'MANUAL';
    const salary = dto.salaryMin || dto.salaryMax ? { min: dto.salaryMin ?? null, max: dto.salaryMax ?? null, currency: 'INR' } : parseSalary(dto.description);
    const externalId = sha256(normalizeUrl(dto.url) ?? `${dto.company}|${dto.title}|${dto.location ?? ''}`).slice(0, 40);
    const r = await this.ingest.ingest(userId, { id: null, type }, [{
      externalId, title: dto.title, company: dto.company, location: dto.location ?? null, description: dto.description, url: dto.url ?? null, applyUrl: dto.url ?? null,
      workMode: dto.workMode ?? parseWorkMode(dto.location, dto.title), employmentType: dto.employmentType ?? parseEmploymentType(dto.title),
      salaryMin: salary.min, salaryMax: salary.max, salaryCurrency: salary.currency, postedAt: null,
    }]);
    const id = r.createdIds[0];
    if (!id) throw new DomainError('DUPLICATE_JOB', 'This job is already in your list.', 409);
    await this.matching.enqueue(userId, [id]);
    return this.get(userId, id);
  }

  async setStatus(userId: string, id: string, status: 'ACTIVE' | 'DISMISSED'): Promise<void> {
    const { count } = await this.prisma.job.updateMany({ where: { id, userId }, data: { status } });
    if (!count) throw notFound('That job');
  }

  async discover(userId: string) {
    return { taskId: (await this.queue.enqueueUnlessOpen(userId, { userId, type: 'JOB_DISCOVERY', priority: 5 })).id };
  }

  async rematch(userId: string, jobId?: string) {
    if (jobId) {
      await this.get(userId, jobId);
      await this.matching.enqueue(userId, [jobId]);
      return { jobs: 1 };
    }
    return { jobs: await this.matching.enqueueAll(userId) };
  }
}
