import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AiError } from '../ai/ai-provider.interface.js';
import { AiService } from '../ai/ai.service.js';
import type { Application, Job } from '../generated/prisma/client.js';
import { type WorkflowContext, WorkflowRunner } from '../langgraph/workflow-runner.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ProfilesService } from '../profiles/profiles.service.js';
import { JobRegistry } from '../queue/job-registry.js';
import { unsupportedClaims } from '../resumes/fact-check.js';

const DAY = 86_400_000;
/** Days of silence before a follow-up is suggested. */
const WAIT: Partial<Record<Application['status'], number>> = { APPLIED: 10, ASSESSMENT: 7, INTERVIEW: 5 };
const MAX_PER_RUN = 5;

const input = z.object({});
const output = z.object({ suggested: z.number() });
const draftSchema = z.object({ message: z.string().max(700) });
type Row = Application & { job: Job };

/** Suggests follow-ups and drafts the text. It never sends anything: Gmail access is read-only. */
@Injectable()
export class FollowUpWorkflow implements OnModuleInit {
  constructor(
    private readonly registry: JobRegistry,
    private readonly runner: WorkflowRunner,
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly profiles: ProfilesService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.registry.register('FOLLOW_UP_SUGGESTIONS', async ({ job, signal }) => {
      const out = await this.runner.run({ type: 'FOLLOW_UP_SUGGESTIONS', userId: job.userId, jobId: job.id, signal }, { input, output }, {}, (ctx) => this.graph(ctx));
      return { suggested: out.suggested };
    });
  }

  private graph(ctx: WorkflowContext) {
    const State = Annotation.Root({ due: Annotation<Row[]>, drafts: Annotation<{ id: string; text: string }[]>, suggested: Annotation<number> });
    return new StateGraph(State)
      .addNode('findDue', async () => {
        const open = await this.prisma.application.findMany({
          where: { userId: ctx.userId, status: { in: Object.keys(WAIT) as Application['status'][] }, followUpAt: null },
          include: { job: true, history: { orderBy: { createdAt: 'desc' }, take: 1 }, emails: { orderBy: { receivedAt: 'desc' }, take: 1 }, events: { where: { startsAt: { gt: new Date() } }, take: 1 } },
        });
        const due = open.filter((a) => {
          const last = Math.max(a.appliedAt?.getTime() ?? 0, a.history[0]?.createdAt.getTime() ?? 0, a.emails[0]?.receivedAt.getTime() ?? 0);
          return !a.events.length && Date.now() - last > (WAIT[a.status] ?? 999) * DAY;
        });
        return { due: due.slice(0, MAX_PER_RUN), drafts: [], suggested: 0 };
      })
      .addNode('draft', async (s) => {
        const profile = await this.profiles.get(ctx.userId);
        const drafts: { id: string; text: string }[] = [];
        for (const app of s.due) {
          const stage = app.status === 'INTERVIEW' ? 'after my interview' : app.status === 'ASSESSMENT' ? 'after completing the assessment' : 'after applying';
          let text = `Hello,\n\nI am writing to follow up on my application for the ${app.job.title} role at ${app.job.company}. I remain interested, and I would be glad to share anything else that helps. Is there an update on the next steps?\n\nRegards,\n${profile.fullName ?? ''}`.trim();
          if (this.ai.configured) {
            try {
              const reply = await this.ai.generate({
                userId: ctx.userId, type: 'follow-up', executionId: ctx.executionId, signal: ctx.signal, maxOutputTokens: 400, schema: draftSchema,
                instructions: 'Write a polite follow-up email body of 50 to 90 words for a job applicant. State no facts beyond the ones given. No subject line and no signature.',
                input: JSON.stringify({ role: app.job.title.slice(0, 150), company: app.job.company.slice(0, 100), writing: stage }), cacheKey: [app.id, stage],
              });
              if (!unsupportedClaims(reply.message, profile, [app.job.title, app.job.company]).length) text = `${reply.message.trim()}\n\nRegards,\n${profile.fullName ?? ''}`.trim();
            } catch (e) {
              if (!(e instanceof AiError) || e.code === 'ABORTED') throw e;
            }
          }
          drafts.push({ id: app.id, text });
        }
        return { drafts };
      })
      .addNode('suggest', async (s) => {
        for (const d of s.drafts) {
          const app = s.due.find((a) => a.id === d.id)!;
          await this.prisma.application.update({ where: { id: d.id }, data: { followUpAt: new Date(), followUpDraft: d.text } });
          await this.notifications.notify(ctx.userId, {
            type: 'REMINDER', title: `Follow up with ${app.job.company}?`, body: `There was no news about ${app.job.title}. A draft message is ready.`, link: `/applications/${app.id}`, dedupeKey: `followup:${app.id}:${app.status}`,
          });
        }
        return { suggested: s.drafts.length };
      })
      .addEdge(START, 'findDue')
      .addConditionalEdges('findDue', (s) => (s.due.length ? 'draft' : END), ['draft', END])
      .addEdge('draft', 'suggest')
      .addEdge('suggest', END)
      .compile();
  }
}
