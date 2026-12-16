import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AiError } from '../ai/ai-provider.interface.js';
import { untrusted } from '../ai/ai-response-validator.js';
import { AiService } from '../ai/ai.service.js';
import { ApplicationStatusService } from '../applications/application-status.service.js';
import { canMove } from '../applications/status.js';
import { CalendarService } from '../calendar/calendar.service.js';
import { sha256 } from '../common/crypto.service.js';
import { errorMessage, PermanentJobError } from '../common/errors.js';
import { normalize } from '../common/text.js';
import { zonedTime } from '../common/time.js';
import type { EmailAccount } from '../generated/prisma/client.js';
import { EmailClassification, type EmailReviewState } from '../generated/prisma/enums.js';
import { type WorkflowContext, WorkflowRunner } from '../langgraph/workflow-runner.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { isUniqueViolation, PrismaService } from '../prisma/prisma.service.js';
import { type JobContext, JobRegistry } from '../queue/job-registry.js';
import { EmailAccountService } from './email-account.service.js';
import {
  type Classified, classifyByRules, type EmailMatch, looksRelevant, matchApplication, MIN_CLASS_CONFIDENCE, MIN_MATCH_CONFIDENCE, STATUS_FOR, type TrackedApplication,
} from './email-rules.js';
import { GmailAuthError, GmailClient, type GmailMessage, HistoryExpiredError } from './gmail.client.js';
import { type InterviewTime, meetingLink, parseIcs, parseInterviewText } from './interview-rules.js';

const FIRST_SYNC_DAYS = 30;
const MAX_MESSAGES = 300;
const syncPayload = z.object({ accountId: z.uuid() });

const classifyInput = z.object({ messageId: z.string() });
const classifyOutput = z.object({ classification: z.enum(EmailClassification), reviewState: z.string(), eventId: z.string().nullable() });
const interviewInput = z.object({ emailEventId: z.uuid() });
const interviewOutput = z.object({ calendarEventId: z.string().nullable() });

const aiClassSchema = z.object({
  classification: z.enum(EmailClassification), confidence: z.number().min(0).max(1),
  quote: z.string().max(200).describe('the exact words from the email that show this'),
});
const aiInterviewSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), time: z.string().regex(/^\d{2}:\d{2}$/).nullable().describe('24 hour'),
  round: z.string().max(100).nullable(), interviewer: z.string().max(120).nullable(),
});

@Injectable()
export class EmailWorkflows implements OnModuleInit {
  private readonly logger = new Logger('Email');

  constructor(
    private readonly registry: JobRegistry,
    private readonly runner: WorkflowRunner,
    private readonly prisma: PrismaService,
    private readonly gmail: GmailClient,
    private readonly accounts: EmailAccountService,
    private readonly ai: AiService,
    private readonly statuses: ApplicationStatusService,
    private readonly calendar: CalendarService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.registry.register('EMAIL_SYNC', (ctx) => this.sync(ctx));
  }

  // ------------------------------------------------------------ sync

  private async sync({ job, signal }: JobContext) {
    const { accountId } = syncPayload.parse(job.payload);
    const account = await this.prisma.emailAccount.findFirst({ where: { id: accountId, userId: job.userId, status: 'CONNECTED' } });
    if (!account) throw new PermanentJobError('Gmail is not connected.');
    try {
      const token = await this.accounts.accessToken(account);
      const { ids, historyId } = await this.newMessages(token, account, signal);
      const companies = (await this.prisma.application.findMany({ where: { userId: job.userId }, select: { job: { select: { company: true } } } })).map((a) => a.job.company);
      let [relevant, updated] = [0, 0];
      for (const id of ids) {
        signal.throwIfAborted();
        if (await this.prisma.emailEvent.findUnique({ where: { emailAccountId_providerMessageId: { emailAccountId: account.id, providerMessageId: id } }, select: { id: true } })) continue;
        const head = await this.gmail.headers(token, id, signal);
        if (!head || head.fromAddress === account.emailAddress || !looksRelevant(head, companies)) continue;
        const message = await this.gmail.full(token, id, signal);
        if (!message) continue;
        const result = await this.process(account, message, job.id, signal);
        if (result.eventId) relevant += 1;
        if (result.reviewState === 'APPLIED') updated += 1;
      }
      // Moves on only after every message was handled, so a failure repeats messages and never skips them.
      await this.prisma.emailAccount.update({ where: { id: account.id }, data: { historyId, lastSyncedAt: new Date(), lastError: null } });
      return { checked: ids.length, relevant, updated };
    } catch (e) {
      if (e instanceof GmailAuthError) {
        await this.accounts.needsReconnect(account);
        throw new PermanentJobError('Gmail needs to be connected again.');
      }
      if (!signal.aborted) await this.prisma.emailAccount.update({ where: { id: account.id }, data: { lastError: errorMessage(e) } });
      throw e;
    }
  }

  private async newMessages(token: string, account: EmailAccount, signal: AbortSignal): Promise<{ ids: string[]; historyId: string }> {
    if (account.historyId) {
      try {
        return await this.gmail.since(token, account.historyId, signal);
      } catch (e) {
        if (!(e instanceof HistoryExpiredError)) throw e;
      }
    }
    // The position is read first, so mail that arrives during the search is found by the next sync.
    const { historyId } = await this.gmail.profile(token);
    const days = account.lastSyncedAt ? Math.min(90, Math.ceil((Date.now() - account.lastSyncedAt.getTime()) / 86_400_000) + 1) : FIRST_SYNC_DAYS;
    const query = `newer_than:${days}d -in:sent -in:chats -in:drafts {application applying applied interview assessment "coding test" "coding challenge" offer recruiter candidate "your profile"}`;
    const ids = await this.gmail.search(token, query, MAX_MESSAGES, signal);
    return { ids: ids.reverse(), historyId };
  }

  private async process(account: EmailAccount, message: GmailMessage, jobId: string, signal: AbortSignal) {
    const result = await this.runner.run(
      { type: 'EMAIL_CLASSIFICATION', userId: account.userId, jobId, subjectId: message.id, signal },
      { input: classifyInput, output: classifyOutput }, { messageId: message.id }, (ctx) => this.classifyGraph(ctx, account, message),
    );
    if (result.eventId && result.classification === 'INTERVIEW') {
      const emailEventId = result.eventId;
      await this.runner.run(
        { type: 'INTERVIEW_EXTRACTION', userId: account.userId, jobId, subjectId: emailEventId, signal },
        { input: interviewInput, output: interviewOutput }, { emailEventId }, (ctx) => this.interviewGraph(ctx, message),
      ).catch((e: unknown) => {
        if (signal.aborted) throw e;
        // The email itself is recorded. A missing calendar entry must not repeat the whole sync.
        this.logger.warn(`Interview details could not be read: ${errorMessage(e)}`);
      });
    }
    return result;
  }

  // ------------------------------------------------------------ classification

  private classifyGraph(ctx: WorkflowContext, account: EmailAccount, m: GmailMessage) {
    const State = Annotation.Root({
      messageId: Annotation<string>, result: Annotation<Classified>, by: Annotation<string>, match: Annotation<EmailMatch>, apps: Annotation<TrackedApplication[]>,
      classification: Annotation<EmailClassification>, reviewState: Annotation<EmailReviewState>, eventId: Annotation<string | null>,
    });
    return new StateGraph(State)
      .addNode('applyRules', () => {
        const result = classifyByRules(m);
        return { result, by: 'rules', classification: result.classification };
      })
      .addNode('askAi', async (s) => {
        try {
          const text = `Subject: ${m.subject}\nFrom: ${m.fromName ?? ''}\n\n${m.text.slice(0, 3500)}`;
          const r = await this.ai.generate({
            userId: ctx.userId, type: 'email-classification', executionId: ctx.executionId, signal: ctx.signal, maxOutputTokens: 400, schema: aiClassSchema, cacheKey: sha256(text),
            instructions: 'Classify an email about a job application. Use OTHER when it is not about an application the reader made. A confirmation that only mentions possible later interviews is APPLICATION_CONFIRMATION.',
            input: untrusted('EMAIL', text, 4200),
          });
          // A claim that is not backed by the email's own words counts for little.
          const backed = r.quote.length >= 8 && normalize(text).includes(normalize(r.quote));
          const agrees = r.classification === s.result.classification;
          const confidence = backed ? Math.min(r.confidence, agrees ? 0.95 : 0.88) : 0.4;
          if (!backed && s.result.classification !== 'OTHER') return {};
          return { result: { classification: r.classification, confidence, evidence: backed ? [r.quote.slice(0, 160)] : [] }, by: 'AI', classification: r.classification };
        } catch (e) {
          if (e instanceof AiError && e.code !== 'ABORTED') return {};
          throw e;
        }
      })
      .addNode('matchApplication', async () => {
        const rows = await this.prisma.application.findMany({
          where: { userId: ctx.userId }, include: { job: { select: { title: true, company: true } }, emails: { select: { threadId: true } } },
        });
        const apps = rows.map((a): TrackedApplication => ({
          id: a.id, company: a.job.company, title: a.job.title, status: a.status, externalRef: a.externalRef, createdAt: a.createdAt, threadIds: a.emails.flatMap((e) => (e.threadId ? [e.threadId] : [])),
        }));
        return { apps, match: matchApplication(m, apps) };
      })
      .addNode('decideAndSave', async (s) => this.decide(ctx, account, m, s))
      .addEdge(START, 'applyRules')
      .addConditionalEdges('applyRules', (s) => (this.ai.configured && s.result.confidence < MIN_CLASS_CONFIDENCE ? 'askAi' : 'matchApplication'), ['askAi', 'matchApplication'])
      .addEdge('askAi', 'matchApplication')
      .addEdge('matchApplication', 'decideAndSave')
      .addEdge('decideAndSave', END)
      .compile();
  }

  /** Strong evidence changes the status. Anything less is shown to the user, who decides. */
  private async decide(ctx: WorkflowContext, account: EmailAccount, m: GmailMessage, s: { result: Classified; by: string; match: EmailMatch; apps: TrackedApplication[] }) {
    const { result, match } = s;
    const app = s.apps.find((a) => a.id === match.applicationId) ?? null;
    if (result.classification === 'OTHER' && !app) return { classification: result.classification, reviewState: 'IGNORED' as const, eventId: null };

    const target = STATUS_FOR[result.classification];
    const strong =
      result.confidence >= MIN_CLASS_CONFIDENCE && match.confidence >= MIN_MATCH_CONFIDENCE && match.senderVerified && m.authenticated &&
      m.receivedAt.getTime() > (app?.createdAt.getTime() ?? 0) - 7 * 86_400_000;
    let reviewState: EmailReviewState = 'INFORMATIONAL';
    if (target && app?.status !== target) reviewState = strong && app && canMove(app.status, target) ? 'APPLIED' : 'NEEDS_REVIEW';
    // A late confirmation for an application that is already further along changes nothing.
    if (result.classification === 'APPLICATION_CONFIRMATION' && app && ['ASSESSMENT', 'INTERVIEW', 'OFFER', 'REJECTED'].includes(app.status)) reviewState = 'INFORMATIONAL';

    try {
      const event = await this.prisma.$transaction(async (tx) => {
        const row = await tx.emailEvent.create({
          data: {
            userId: ctx.userId, emailAccountId: account.id, applicationId: app?.id ?? null, providerMessageId: m.id, threadId: m.threadId, fromName: m.fromName?.slice(0, 200), fromAddress: m.fromAddress,
            subject: m.subject, snippet: m.snippet, receivedAt: m.receivedAt, classification: result.classification, confidence: result.confidence, matchConfidence: match.confidence,
            classifiedBy: s.by, evidence: result.evidence, reviewState,
          },
        });
        if (reviewState === 'APPLIED' && app && target) {
          await this.statuses.change({ userId: ctx.userId, applicationId: app.id, to: target, origin: 'EMAIL', note: `Email "${m.subject.slice(0, 120)}": ${result.evidence[0] ?? ''}`, appliedAt: m.receivedAt }, tx);
        }
        if (app) await tx.application.update({ where: { id: app.id }, data: { followUpAt: null, followUpDraft: null } });
        return row;
      });
      if (reviewState === 'APPLIED' && app) {
        await this.notifications.notify(ctx.userId, { type: 'EMAIL_UPDATE', title: `${app.company}: ${label(target!)}`, body: m.subject, link: `/applications/${app.id}`, dedupeKey: `email:${event.id}` });
      } else if (reviewState === 'NEEDS_REVIEW') {
        await this.notifications.notify(ctx.userId, { type: 'REVIEW_NEEDED', title: 'An email needs your decision', body: m.subject, link: '/email?review=1', dedupeKey: `email:${event.id}` });
      }
      return { classification: result.classification, reviewState, eventId: event.id };
    } catch (e) {
      if (isUniqueViolation(e)) return { classification: result.classification, reviewState: 'IGNORED' as const, eventId: null };
      throw e;
    }
  }

  // ------------------------------------------------------------ interviews

  private interviewGraph(ctx: WorkflowContext, m: GmailMessage) {
    const State = Annotation.Root({
      emailEventId: Annotation<string>, time: Annotation<InterviewTime | null>, title: Annotation<string | null>, location: Annotation<string | null>,
      round: Annotation<string | null>, interviewer: Annotation<string | null>, calendarEventId: Annotation<string | null>,
    });
    let zone = 'UTC';
    return new StateGraph(State)
      .addNode('readInvitation', async () => {
        zone = (await this.prisma.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { timezone: true } })).timezone;
        const invite = m.calendar ? parseIcs(m.calendar, zone) : null;
        const time = invite ?? parseInterviewText(`${m.subject}\n${m.text}`, m.receivedAt, zone);
        return { time, title: invite?.title ?? null, location: invite?.location ?? null, round: null, interviewer: null, calendarEventId: null };
      })
      .addNode('askAi', async () => {
        try {
          const r = await this.ai.generate({
            userId: ctx.userId, type: 'interview-extraction', executionId: ctx.executionId, signal: ctx.signal, maxOutputTokens: 300, schema: aiInterviewSchema, cacheKey: [m.id, m.subject],
            instructions: `Find the interview date and time in an email received on ${m.receivedAt.toISOString().slice(0, 10)}. Use null for anything the email does not state. Never guess.`,
            input: untrusted('EMAIL', `${m.subject}\n${m.text.slice(0, 3500)}`, 4000),
          });
          if (!r.date || !r.time) return { round: r.round, interviewer: r.interviewer };
          const [y, mo, d] = r.date.split('-').map(Number) as [number, number, number];
          const [h, mi] = r.time.split(':').map(Number) as [number, number];
          const startsAt = zonedTime(zone, y, mo, d, h, mi);
          return { round: r.round, interviewer: r.interviewer, time: { startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000), confirmReason: 'The date and time were read by AI.' } };
        } catch (e) {
          if (e instanceof AiError && e.code !== 'ABORTED') return {};
          throw e;
        }
      })
      .addNode('saveEvent', async (s) => {
        const time = s.time;
        if (!time || time.startsAt.getTime() < m.receivedAt.getTime() - 3_600_000) return {};
        const email = await this.prisma.emailEvent.findUniqueOrThrow({ where: { id: s.emailEventId }, include: { application: { include: { job: true } }, calendarEvent: true } });
        if (email.calendarEvent) return { calendarEventId: email.calendarEvent.id };
        const uncertain = email.reviewState === 'NEEDS_REVIEW' ? 'The email itself still needs your review.' : null;
        const confirmReason = [time.confirmReason, uncertain].filter(Boolean).join(' ') || null;
        const subject = `${m.subject} ${s.round ?? ''}`;
        const type = /technical|coding round|system design/i.test(subject) ? 'TECHNICAL_ROUND' as const : /\bhr\b|human resources/i.test(subject) ? 'HR_ROUND' as const : 'INTERVIEW' as const;
        const url = meetingLink(`${s.location ?? ''}\n${m.text}`);
        const event = await this.prisma.$transaction(async (tx) => {
          const row = await tx.calendarEvent.create({
            data: {
              userId: ctx.userId, applicationId: email.applicationId, emailEventId: email.id, type, status: confirmReason ? 'NEEDS_CONFIRMATION' : 'SCHEDULED', confirmReason,
              title: email.application ? `Interview: ${email.application.job.title}, ${email.application.job.company}`.slice(0, 200) : (s.title ?? m.subject).slice(0, 200),
              location: s.location ?? url, startsAt: time.startsAt, endsAt: time.endsAt,
            },
          });
          await this.calendar.syncInterview(tx, ctx.userId, row, { round: s.round, interviewer: s.interviewer, meetingUrl: url });
          return row;
        });
        await this.notifications.notify(ctx.userId, {
          type: 'INTERVIEW', title: confirmReason ? 'Confirm an interview time' : 'Interview added to your calendar', body: event.title, link: `/calendar?event=${event.id}`, dedupeKey: `interview:${event.id}`,
        });
        return { calendarEventId: event.id };
      })
      .addEdge(START, 'readInvitation')
      .addConditionalEdges('readInvitation', (s) => (!s.time && this.ai.configured ? 'askAi' : 'saveEvent'), ['askAi', 'saveEvent'])
      .addEdge('askAi', 'saveEvent')
      .addEdge('saveEvent', END)
      .compile();
  }
}

const label = (s: string) => s.toLowerCase().replaceAll('_', ' ');
