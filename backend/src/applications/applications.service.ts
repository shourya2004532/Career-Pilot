import { Inject, Injectable } from '@nestjs/common';
import { HIGH_IMPACT, answerIssue } from '../automation/questions.js';
import { reasonsAgainst } from '../automation/permission.js';
import { AuditService } from '../common/audit.service.js';
import { ENV, type Env } from '../common/env.js';
import { DomainError, notFound } from '../common/errors.js';
import { dayStart } from '../common/time.js';
import { normalize } from '../common/text.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isUniqueViolation, PrismaService, type Tx } from '../prisma/prisma.service.js';
import { QueueService } from '../queue/queue.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ApplicationStatusService } from './application-status.service.js';
import type { AnswersDto, CreateDto, ListDto, ResolveDto, RunDto, StatusDto, UpdateDto } from './applications.dto.js';
import { isBeforeApplying, TRANSITIONS } from './status.js';

const summary = {
  job: { select: { id: true, title: true, company: true, location: true, workMode: true, url: true, match: { select: { score: true } } } },
  resumeVersion: { select: { id: true, version: true, fileName: true, resume: { select: { name: true, kind: true } } } },
} satisfies Prisma.ApplicationInclude;

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly statuses: ApplicationStatusService,
    private readonly queue: QueueService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async list(userId: string, q: ListDto) {
    const contains = { contains: q.search, mode: 'insensitive' as const };
    const where: Prisma.ApplicationWhereInput = {
      userId, status: q.status, ...(q.search ? { OR: [{ job: { title: contains } }, { job: { company: contains } }, { notes: contains }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.application.findMany({ where, include: summary, orderBy: { updatedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.application.count({ where }),
    ]);
    return { items: items.map((a) => ({ ...a, nextStatuses: TRANSITIONS[a.status] })), total, page: q.page, pageSize: q.pageSize };
  }

  async get(userId: string, id: string) {
    const app = await this.prisma.application.findFirst({
      where: { id, userId },
      include: {
        ...summary, history: { orderBy: { createdAt: 'desc' } }, questions: { orderBy: { position: 'asc' } }, attempts: { orderBy: { startedAt: 'desc' } },
        emails: { orderBy: { receivedAt: 'desc' }, select: { id: true, subject: true, fromAddress: true, receivedAt: true, classification: true, reviewState: true } },
        events: { orderBy: { startsAt: 'asc' } }, interviews: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!app) throw notFound('That application');
    const [fill, submit] = await Promise.all([this.check(userId, id, 'fill', true), this.check(userId, id, 'submit', true)]);
    return {
      ...app, attempts: app.attempts.map(({ screenshotKey, ...a }) => ({ ...a, hasScreenshot: Boolean(screenshotKey) })),
      nextStatuses: TRANSITIONS[app.status], automation: { fillBlockedBy: fill.reasons, submitBlockedBy: submit.reasons },
    };
  }

  /** The unique constraint on (user, job) decides, so two requests at once still give one application. */
  async create(userId: string, dto: CreateDto) {
    const job = await this.prisma.job.findFirst({ where: { id: dto.jobId, userId } });
    if (!job) throw notFound('That job');
    try {
      return await this.prisma.application.create({
        data: {
          userId, jobId: job.id, status: dto.status, source: job.sourceType, applicationUrl: job.applyUrl ?? job.url,
          history: { create: { toStatus: dto.status, origin: 'USER', note: 'Added to the tracker' } },
        },
        include: summary,
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new DomainError('DUPLICATE_APPLICATION', 'This job is already in your tracker.', 409);
      throw e;
    }
  }

  async update(userId: string, id: string, dto: UpdateDto): Promise<void> {
    if (dto.resumeVersionId) {
      const v = await this.prisma.resumeVersion.findFirst({ where: { id: dto.resumeVersionId, resume: { userId } }, select: { id: true } });
      if (!v) throw notFound('That resume version');
    }
    const { count } = await this.prisma.application.updateMany({
      where: { id, userId }, data: { ...dto, ...(dto.coverLetter === undefined ? {} : { coverLetterBy: dto.coverLetter ? 'USER' : 'NONE' }) },
    });
    if (!count) throw notFound('That application');
  }

  async remove(userId: string, id: string): Promise<void> {
    const app = await this.prisma.application.findFirst({ where: { id, userId }, include: { attempts: true } });
    if (!app) throw notFound('That application');
    if (app.attempts.some((a) => ['STARTED', 'FILLED', 'SUBMITTING'].includes(a.status))) throw new DomainError('IN_PROGRESS', 'Wait for the running attempt to finish.', 409);
    await this.prisma.application.delete({ where: { id } });
    await Promise.all(app.attempts.flatMap((a) => (a.screenshotKey ? [this.storage.delete(a.screenshotKey)] : [])));
  }

  setStatus(userId: string, id: string, dto: StatusDto) {
    return this.statuses.change({ userId, applicationId: id, to: dto.status, origin: 'USER', note: dto.note || undefined, correction: dto.correction, appliedAt: dto.appliedAt });
  }

  // ------------------------------------------------------------ preparing

  async prepare(userId: string, id: string) {
    const app = await this.prisma.application.findFirst({ where: { id, userId } });
    if (!app) throw notFound('That application');
    if (!['SAVED', 'INTERESTED', 'PENDING_REVIEW', 'READY_TO_APPLY'].includes(app.status)) {
      throw new DomainError('INVALID_STATE', 'Only applications that were not sent yet can be prepared.', 409);
    }
    return { taskId: (await this.queue.enqueueUnlessOpen(id, { userId, type: 'APPLICATION_PREPARATION', payload: { applicationId: id }, priority: 10 })).id };
  }

  async saveAnswers(userId: string, id: string, dto: AnswersDto) {
    const app = await this.prisma.application.findFirst({ where: { id, userId }, select: { status: true } });
    if (!app) throw notFound('That application');
    // Once sent, the answers are part of the record of what was sent.
    if (!isBeforeApplying(app.status)) throw new DomainError('INVALID_STATE', 'This application was already sent, so its answers cannot change.', 409);
    const questions = await this.prisma.applicationQuestion.findMany({ where: { applicationId: id, application: { userId } } });
    await this.prisma.$transaction(async (tx) => {
      for (const a of dto.answers) {
        const q = questions.find((x) => x.id === a.id);
        if (!q) throw notFound('That question');
        const answer = a.answer?.trim() || null;
        const issue = answerIssue({ ...q, answer });
        await tx.applicationQuestion.update({ where: { id: q.id }, data: { answer, answerSource: answer ? 'USER' : 'NONE', approved: Boolean(answer) && !issue, issue } });
        if (a.remember && answer && !issue) {
          const normalizedQuestion = normalize(q.label);
          const data = { question: q.label, category: q.category, answer };
          await tx.savedAnswer.upsert({
            where: { userId_normalizedQuestion: { userId, normalizedQuestion } }, create: { userId, normalizedQuestion, ...data }, update: data,
          });
        }
      }
    });
    await this.refreshReadiness(userId, id);
    return this.get(userId, id);
  }

  /** Moves between Pending Review and Ready to Apply as the last open question is answered or reopened. */
  private async refreshReadiness(userId: string, id: string): Promise<void> {
    const [app, issues] = await Promise.all([this.prisma.application.findFirst({ where: { id, userId } }), this.openIssues(id)]);
    if (app?.status === 'PENDING_REVIEW' && app.preparedAt && !issues.length) {
      await this.statuses.change({ userId, applicationId: id, to: 'READY_TO_APPLY', origin: 'USER', note: 'Every question has an answer' });
    } else if (app?.status === 'READY_TO_APPLY' && issues.length) {
      await this.statuses.change({ userId, applicationId: id, to: 'PENDING_REVIEW', origin: 'SYSTEM', note: 'A question needs an answer' });
      await this.prisma.application.update({ where: { id }, data: { reviewReasons: issues } });
    }
  }

  async openIssues(id: string, db: Tx = this.prisma): Promise<string[]> {
    const questions = await db.applicationQuestion.findMany({ where: { applicationId: id }, orderBy: { position: 'asc' } });
    return questions.flatMap((q) => {
      const issue = q.issue ?? answerIssue(q);
      if (issue) return [`"${q.label.slice(0, 100)}": ${issue}`];
      // An answer to a high-impact question counts only when it came from the user.
      if (q.answer && (q.highImpact || HIGH_IMPACT.has(q.category)) && !['USER', 'SAVED_ANSWER'].includes(q.answerSource)) return [`"${q.label.slice(0, 100)}": Only you can answer this.`];
      return [];
    });
  }

  // ------------------------------------------------------------ automation

  /** Collects the facts for permission.ts. The worker calls this again before it submits. */
  async check(userId: string, id: string, action: 'fill' | 'submit', approvedByUser: boolean, currentAttemptId?: string) {
    const [app, user] = await Promise.all([
      this.prisma.application.findFirst({ where: { id, userId }, include: { job: { include: { match: true } }, attempts: true } }),
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { preference: true } }),
    ]);
    if (!app || !user.preference) throw notFound('That application');
    const applyUrl = app.applicationUrl;
    const host = applyUrl && URL.canParse(applyUrl) ? new URL(applyUrl).host.toLowerCase() : null;
    const [permission, submittedToday, openIssues] = await Promise.all([
      host ? this.prisma.automationHostPermission.findUnique({ where: { userId_host: { userId, host } } }) : null,
      this.prisma.applicationSubmissionAttempt.count({
        where: { application: { userId }, submitClickedAt: { gte: dayStart(new Date(), user.timezone) }, status: { in: ['SUBMITTING', 'VERIFIED', 'UNCERTAIN'] } },
      }),
      this.openIssues(id),
    ]);
    const p = user.preference;
    const reasons = reasonsAgainst({
      automationEnabled: this.env.AUTOMATION_ENABLED, mode: p.automationMode, automaticConsent: p.automaticConsentAt !== null, approvedByUser, action, applyUrl,
      hostLevel: permission?.level ?? null, status: app.status, hasResume: app.resumeVersionId !== null, openIssues,
      attempts: app.attempts.filter((a) => a.id !== currentAttemptId).map((a) => a.status), submittedToday, dailyLimit: p.maxApplicationsPerDay,
      score: app.job.match?.score ?? null, minScore: p.autoApplyMinScore,
    });
    return { reasons, app, mode: p.automationMode };
  }

  async run(userId: string, id: string, dto: RunDto) {
    const { reasons, app } = await this.check(userId, id, dto.action, true);
    if (!app.preparedAt) throw new DomainError('NOT_PREPARED', 'Prepare the application first.', 409);
    if (dto.action === 'submit' && !dto.confirmed) throw new DomainError('CONFIRMATION_REQUIRED', 'Confirm that you reviewed the answers and want to submit.');
    if (reasons.length) throw new DomainError('AUTOMATION_BLOCKED', reasons[0], 409, { reasons });
    await this.audit.record({ action: `application.${dto.action}_requested`, userId, entity: 'Application', entityId: id });
    const job = await this.queue.enqueueUnlessOpen(id, {
      userId, type: 'APPLICATION_AUTOMATION', payload: { applicationId: id, action: dto.action, approvedByUser: true }, priority: 10, maxAttempts: 2,
    });
    return { taskId: job.id };
  }

  /** The user looked at the employer's site or their inbox and says what really happened. */
  async resolveAttempt(userId: string, id: string, attemptId: string, dto: ResolveDto): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const attempt = await tx.applicationSubmissionAttempt.findFirst({ where: { id: attemptId, applicationId: id, application: { userId }, status: 'UNCERTAIN' } });
      if (!attempt) throw notFound('An attempt that needs an answer');
      await tx.applicationSubmissionAttempt.update({
        where: { id: attempt.id },
        data: { status: dto.submitted ? 'VERIFIED' : 'NOT_SUBMITTED', evidence: { ...(attempt.evidence as Prisma.JsonObject | null), confirmedByUser: true, note: dto.note } },
      });
      if (dto.submitted) {
        await this.statuses.change({ userId, applicationId: id, to: 'APPLIED', origin: 'USER', note: `Confirmed by you: ${dto.note}`, appliedAt: attempt.submitClickedAt ?? attempt.startedAt }, tx);
      } else {
        await tx.application.update({ where: { id }, data: { reviewReasons: [] } });
      }
    });
  }

  async screenshot(userId: string, id: string, attemptId: string) {
    const attempt = await this.prisma.applicationSubmissionAttempt.findFirst({ where: { id: attemptId, applicationId: id, application: { userId } } });
    if (!attempt?.screenshotKey) throw notFound('That screenshot');
    return this.storage.stream(attempt.screenshotKey);
  }
}
