import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ApplicationStatusService } from '../applications/application-status.service.js';
import { canMove } from '../applications/status.js';
import { notFound } from '../common/errors.js';
import { pageQuery, uuid } from '../common/schemas.js';
import { EmailClassification, EmailReviewState } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { STATUS_FOR } from './email-rules.js';

export const listEmailsSchema = z.object({ ...pageQuery, reviewState: z.enum(EmailReviewState).optional(), classification: z.enum(EmailClassification).optional() });
export const correctSchema = z.object({ classification: z.enum(EmailClassification), applicationId: uuid.nullable(), updateStatus: z.boolean().default(false) });
export type CorrectDto = z.infer<typeof correctSchema>;

@Injectable()
export class EmailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly statuses: ApplicationStatusService,
  ) {}

  async list(userId: string, q: z.infer<typeof listEmailsSchema>) {
    const where = { userId, reviewState: q.reviewState, classification: q.classification };
    const [items, total, needsReview] = await Promise.all([
      this.prisma.emailEvent.findMany({
        where, orderBy: { receivedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
        include: { application: { select: { id: true, status: true, job: { select: { title: true, company: true } } } } },
      }),
      this.prisma.emailEvent.count({ where }),
      this.prisma.emailEvent.count({ where: { userId, reviewState: 'NEEDS_REVIEW' } }),
    ]);
    return { items, total, needsReview, page: q.page, pageSize: q.pageSize };
  }

  /** The user's word replaces the automatic reading, and the status follows only if they ask for it. */
  async correct(userId: string, id: string, dto: CorrectDto): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const event = await tx.emailEvent.findFirst({ where: { id, userId } });
      if (!event) throw notFound('That email');
      const app = dto.applicationId ? await tx.application.findFirst({ where: { id: dto.applicationId, userId } }) : null;
      if (dto.applicationId && !app) throw notFound('That application');
      await tx.emailEvent.update({ where: { id }, data: { classification: dto.classification, applicationId: app?.id ?? null, reviewState: 'CORRECTED', classifiedBy: 'you' } });
      await tx.calendarEvent.updateMany({ where: { emailEventId: id, userId }, data: { applicationId: app?.id ?? null } });
      const to = STATUS_FOR[dto.classification];
      if (dto.updateStatus && app && to && app.status !== to) {
        await this.statuses.change({ userId, applicationId: app.id, to, origin: 'USER', note: `Based on the email "${event.subject.slice(0, 120)}"`, correction: !canMove(app.status, to), appliedAt: event.receivedAt }, tx);
      }
    });
  }

  async ignore(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.emailEvent.updateMany({ where: { id, userId }, data: { reviewState: 'IGNORED' } });
    if (!count) throw notFound('That email');
  }
}
