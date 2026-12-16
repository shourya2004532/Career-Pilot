import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { DomainError, notFound } from '../common/errors.js';
import { optInt, optText, optUrl, reqText, uuid } from '../common/schemas.js';
import { CalendarEventStatus, CalendarEventType } from '../generated/prisma/enums.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';

const fields = z.object({
  type: z.enum(CalendarEventType), title: reqText(200), description: optText(5000), location: optText(500),
  startsAt: z.coerce.date(), endsAt: z.coerce.date(), allDay: z.boolean().default(false), reminderMinutes: optInt(0, 20_160),
  applicationId: uuid.nullable().optional(), round: optText(120), interviewer: optText(200), meetingUrl: optUrl, outcome: optText(2000),
});
const ordered = { path: ['endsAt'], message: 'The end must not be before the start' };
export const createEventSchema = fields.refine((e) => e.endsAt >= e.startsAt, ordered);
export const updateEventSchema = fields.partial().extend({ allDay: z.boolean().optional(), status: z.enum(CalendarEventStatus).optional() })
  .refine((e) => !e.startsAt || !e.endsAt || e.endsAt >= e.startsAt, ordered);
export const rangeSchema = z.object({ from: z.coerce.date(), to: z.coerce.date() }).refine((r) => r.to > r.from && r.to.getTime() - r.from.getTime() < 400 * 86_400_000, 'Choose a range of up to 400 days');

export type CreateEventDto = z.infer<typeof createEventSchema>;
export type UpdateEventDto = z.infer<typeof updateEventSchema>;

const INTERVIEW_TYPES = new Set<string>(['INTERVIEW', 'TECHNICAL_ROUND', 'HR_ROUND']);
const include = { application: { select: { id: true, status: true, job: { select: { title: true, company: true } } } }, interview: true } as const;

@Injectable()
export class CalendarService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string, range: { from: Date; to: Date }) {
    return this.prisma.calendarEvent.findMany({ where: { userId, startsAt: { lt: range.to }, endsAt: { gte: range.from } }, include, orderBy: { startsAt: 'asc' } });
  }

  async get(userId: string, id: string, db: Tx = this.prisma) {
    const event = await db.calendarEvent.findFirst({ where: { id, userId }, include });
    if (!event) throw notFound('That event');
    return event;
  }

  create(userId: string, dto: CreateEventDto) {
    const { round, interviewer, meetingUrl, outcome, ...event } = dto;
    return this.prisma.$transaction(async (tx) => {
      await this.assertApplication(tx, userId, dto.applicationId);
      const row = await tx.calendarEvent.create({ data: { ...event, userId } });
      await this.syncInterview(tx, userId, row, { round, interviewer, meetingUrl, outcome });
      return this.get(userId, row.id, tx);
    });
  }

  update(userId: string, id: string, dto: UpdateEventDto) {
    const { round, interviewer, meetingUrl, outcome, ...event } = dto;
    return this.prisma.$transaction(async (tx) => {
      const current = await this.get(userId, id, tx);
      await this.assertApplication(tx, userId, dto.applicationId);
      const startsAt = event.startsAt ?? current.startsAt;
      // Moving only the start keeps the length.
      const endsAt = event.endsAt ?? (event.startsAt ? new Date(startsAt.getTime() + current.endsAt.getTime() - current.startsAt.getTime()) : current.endsAt);
      if (endsAt < startsAt) throw new DomainError('INVALID_TIME', 'The end must not be before the start.');
      const moved = startsAt.getTime() !== current.startsAt.getTime() || (event.reminderMinutes !== undefined && event.reminderMinutes !== current.reminderMinutes);
      const status = event.status ?? current.status;
      const row = await tx.calendarEvent.update({
        where: { id: current.id },
        data: { ...event, startsAt, endsAt, ...(moved ? { reminderSentAt: null } : {}), ...(status !== 'NEEDS_CONFIRMATION' ? { confirmReason: null } : {}) },
      });
      await this.syncInterview(tx, userId, row, { round, interviewer, meetingUrl, outcome });
      return this.get(userId, row.id, tx);
    });
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.interview.deleteMany({ where: { calendarEventId: id, userId } }),
      this.prisma.calendarEvent.deleteMany({ where: { id, userId } }),
    ]).then(([, events]) => {
      if (!events.count) throw notFound('That event');
    });
  }

  private async assertApplication(tx: Tx, userId: string, id: string | null | undefined): Promise<void> {
    if (id && !(await tx.application.findFirst({ where: { id, userId }, select: { id: true } }))) throw notFound('That application');
  }

  /** An interview event for an application also has an Interview row with the round, people and outcome. */
  async syncInterview(
    tx: Tx, userId: string, event: { id: string; type: string; applicationId: string | null },
    details: { round?: string | null; interviewer?: string | null; meetingUrl?: string | null; outcome?: string | null },
  ): Promise<void> {
    if (!INTERVIEW_TYPES.has(event.type) || !event.applicationId) {
      await tx.interview.deleteMany({ where: { calendarEventId: event.id } });
      return;
    }
    await tx.interview.upsert({
      where: { calendarEventId: event.id }, create: { userId, applicationId: event.applicationId, calendarEventId: event.id, ...details }, update: { applicationId: event.applicationId, ...details },
    });
  }
}
