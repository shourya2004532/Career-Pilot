import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AiError } from '../ai/ai-provider.interface.js';
import { AiBudgetService } from '../ai/ai-budget.service.js';
import { untrusted } from '../ai/ai-response-validator.js';
import { AiService } from '../ai/ai.service.js';
import { JobDeferredError, PermanentJobError } from '../common/errors.js';
import type { Job, JobPreference, Prisma } from '../generated/prisma/client.js';
import { type WorkflowContext, WorkflowRunner } from '../langgraph/workflow-runner.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type FullProfile, profileFacts, ProfilesService } from '../profiles/profiles.service.js';
import { JobRegistry } from '../queue/job-registry.js';
import { QueueService } from '../queue/queue.service.js';
import { type Candidate, explain, type MatchResult, PREFERRED_COMPANY_BONUS, scoreJob, type Weights } from './scoring.js';
import { findSkills } from './skills.js';

const BATCH = 5;
const matchPayload = z.object({ jobIds: z.array(z.uuid()).min(1).max(200) });
const matchOutput = z.object({ scored: z.number(), aiEvaluated: z.number() });

const aiMatchSchema = z.object({
  results: z.array(z.object({
    n: z.number().int().min(1).describe('job number'),
    roleRelevance: z.number().min(0).max(100),
    strengths: z.array(z.string().max(160)).max(3),
    weaknesses: z.array(z.string().max(160)).max(3),
    missingSkills: z.array(z.string().max(60)).max(6),
    explanation: z.string().max(320),
  })).max(BATCH),
});
type AiMatch = z.infer<typeof aiMatchSchema>['results'][number];

interface Scored { job: Job; result: MatchResult }

@Injectable()
export class MatchingService implements OnModuleInit {
  private readonly listeners: ((userId: string, jobIds: string[]) => Promise<void>)[] = [];

  constructor(
    private readonly registry: JobRegistry,
    private readonly runner: WorkflowRunner,
    private readonly prisma: PrismaService,
    private readonly profiles: ProfilesService,
    private readonly ai: AiService,
    private readonly budget: AiBudgetService,
    private readonly queue: QueueService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Lets the applications module react to new scores without this module knowing about it. */
  onMatched(listener: (userId: string, jobIds: string[]) => Promise<void>): void {
    this.listeners.push(listener);
  }

  onModuleInit(): void {
    this.registry.register('JOB_MATCHING', async ({ job, signal }) => {
      const input = matchPayload.parse(job.payload);
      const out = await this.runner.run(
        { type: 'JOB_MATCHING', userId: job.userId, jobId: job.id, signal }, { input: matchPayload, output: matchOutput }, input, (ctx) => this.graph(ctx),
      );
      return { scored: out.scored, aiEvaluated: out.aiEvaluated };
    });
  }

  /** Several jobs share one AI request, which saves repeating the profile for each. */
  async enqueue(userId: string, jobIds: string[]): Promise<void> {
    for (let i = 0; i < jobIds.length; i += BATCH * 4) {
      const chunk = jobIds.slice(i, i + BATCH * 4);
      await this.queue.enqueueUnlessOpen(chunk.join(',').slice(0, 800), { userId, type: 'JOB_MATCHING', payload: { jobIds: chunk } });
    }
  }

  async enqueueAll(userId: string): Promise<number> {
    const jobs = await this.prisma.job.findMany({ where: { userId, status: 'ACTIVE' }, select: { id: true }, orderBy: { firstSeenAt: 'desc' }, take: 1000 });
    await this.enqueue(userId, jobs.map((j) => j.id));
    return jobs.length;
  }

  async candidate(userId: string): Promise<{ candidate: Candidate; weights: Weights; preference: JobPreference; profile: FullProfile }> {
    const [profile, p] = await Promise.all([this.profiles.get(userId), this.prisma.jobPreference.findUniqueOrThrow({ where: { userId } })]);
    const either = <T>(a: T[], b: T[]) => (a.length ? a : b);
    return {
      profile, preference: p,
      weights: { skills: p.weightSkills, experience: p.weightExperience, role: p.weightRole, location: p.weightLocation, salary: p.weightSalary },
      candidate: {
        skills: statedSkills(profile), yearsExperience: profile.yearsExperience === null ? null : Number(profile.yearsExperience),
        roles: either(p.roles, profile.preferredRoles), keywords: p.keywords, locations: either(p.locations, profile.preferredLocations),
        workModes: either(p.workModes, profile.workModes), employmentTypes: either(p.employmentTypes, profile.employmentTypes),
        salaryMin: p.salaryMin ?? profile.salaryExpectationMin, salaryCurrency: p.salaryMin ? p.salaryCurrency : profile.salaryCurrency,
        excludedCompanies: p.excludedCompanies, excludedKeywords: p.excludedKeywords,
        preferredCompanies: [...p.preferredCompanies, ...profile.preferredCompanies], experienceMin: p.experienceMin, experienceMax: p.experienceMax,
      },
    };
  }

  private graph(ctx: WorkflowContext) {
    const State = Annotation.Root({
      jobIds: Annotation<string[]>,
      scored: Annotation<number>,
      aiEvaluated: Annotation<number>,
      items: Annotation<Scored[]>,
      shortlist: Annotation<Scored[]>,
    });
    let setup: Awaited<ReturnType<MatchingService['candidate']>>;

    return new StateGraph(State)
      .addNode('loadProfile', async () => {
        setup = await this.candidate(ctx.userId);
        return { scored: 0, aiEvaluated: 0 };
      })
      // Saved before any AI call, so every job has a score even with no AI at all.
      .addNode('scoreByRules', async (s) => {
        const jobs = await this.prisma.job.findMany({ where: { id: { in: s.jobIds }, userId: ctx.userId }, include: { match: true } });
        if (!jobs.length) throw new PermanentJobError('The jobs were deleted.');
        const items: Scored[] = [];
        for (const job of jobs) {
          const result = scoreJob(job, setup.candidate, setup.weights);
          await this.save(ctx.userId, job, result, setup.weights);
          items.push({ job, result });
        }
        const shortlist = items.filter((i) => i.result.score >= setup.preference.aiMatchThreshold).sort((a, b) => b.result.score - a.result.score);
        return { items, shortlist, scored: items.length };
      })
      .addNode('compareWithAi', async (s) => {
        let done = 0;
        for (let i = 0; i < s.shortlist.length; i += BATCH) {
          ctx.signal.throwIfAborted();
          const batch = s.shortlist.slice(i, i + BATCH);
          try {
            done += await this.evaluate(ctx, batch, setup);
          } catch (e) {
            if (!(e instanceof AiError) || e.code === 'ABORTED') throw e;
            if (e.code === 'BUDGET_EXCEEDED') {
              // Rule scores are already saved. The job waits for the budget and then adds the AI part.
              await this.notifyMatches(ctx.userId, s.items, setup.preference);
              throw new JobDeferredError('AI_BUDGET', (await this.budget.state(ctx.userId)).resetsAt, 'Waiting for the AI budget.');
            }
            // Any other failure leaves the rule scores in place for this batch.
          }
        }
        return { aiEvaluated: done };
      })
      .addNode('notify', async (s) => {
        await this.notifyMatches(ctx.userId, s.items, setup.preference);
        for (const listener of this.listeners) await listener(ctx.userId, s.items.map((i) => i.job.id));
        return {};
      })
      .addEdge(START, 'loadProfile')
      .addEdge('loadProfile', 'scoreByRules')
      .addConditionalEdges('scoreByRules', (s) => (this.ai.configured && s.shortlist.length ? 'compareWithAi' : 'notify'), ['compareWithAi', 'notify'])
      .addEdge('compareWithAi', 'notify')
      .addEdge('notify', END)
      .compile();
  }

  private async evaluate(ctx: WorkflowContext, batch: Scored[], setup: Awaited<ReturnType<MatchingService['candidate']>>): Promise<number> {
    const facts = { ...profileFacts(setup.profile, 5), wantedRoles: setup.candidate.roles };
    const perJob = Math.floor(7000 / batch.length);
    const jobs = batch.map(({ job }) => `${job.title} at ${job.company}\n${keyParts(job.description, perJob - 150)}`);
    const reply = await this.ai.generate({
      userId: ctx.userId, type: 'job-match', executionId: ctx.executionId, signal: ctx.signal,
      instructions:
        'Compare a candidate with jobs. Judge only from the facts given. roleRelevance is how close the job’s actual work is to the candidate’s wanted roles and background. ' +
        'Keep every sentence short, and address the candidate as "you". Return one result per job number.',
      input: `CANDIDATE: ${JSON.stringify(facts).slice(0, 2200)}\n${jobs.map((j, i) => `Job ${i + 1}:\n${untrusted('JOB', j, perJob)}`).join('\n')}`,
      cacheKey: [facts, jobs], schema: aiMatchSchema,
    });
    let done = 0;
    for (const r of reply.results) {
      const item = batch[r.n - 1];
      if (!item) continue;
      const result = scoreJob(item.job, setup.candidate, setup.weights, Math.round(r.roleRelevance));
      item.result = result;
      await this.save(ctx.userId, item.job, result, setup.weights, r);
      done += 1;
    }
    return done;
  }

  private async save(userId: string, job: Job, result: MatchResult, weights: Weights, ai?: AiMatch): Promise<void> {
    // A skill the AI calls missing counts only if the job names it and the profile does not.
    const named = (skill: string) => job.description.toLowerCase().includes(skill.toLowerCase());
    const extra = (ai?.missingSkills ?? []).filter((s) => named(s) && ![...result.missingSkills, ...result.matchedSkills].some((x) => x.toLowerCase() === s.toLowerCase()));
    const data = {
      score: result.score, breakdown: result.breakdown as unknown as Prisma.InputJsonValue, weights: weights as unknown as Prisma.InputJsonValue,
      matchedSkills: result.matchedSkills, missingSkills: [...result.missingSkills, ...extra], strengths: [...(result.preferredCompany ? [`One of your preferred companies (+${PREFERRED_COMPANY_BONUS} points)`] : []), ...(ai?.strengths ?? [])], weaknesses: ai?.weaknesses ?? [],
      explanation: ai?.explanation ?? explain(result), aiEvaluated: Boolean(ai), aiModel: ai ? this.ai.model : null, evaluatedAt: new Date(),
    };
    await this.prisma.jobMatch.upsert({ where: { jobId: job.id }, create: { userId, jobId: job.id, ...data }, update: data });
  }

  private async notifyMatches(userId: string, items: Scored[], pref: JobPreference): Promise<void> {
    for (const { job, result } of items.filter((i) => i.result.score >= Math.max(pref.minMatchScore, 75) && i.job.status === 'ACTIVE').slice(0, 5)) {
      await this.notifications.notify(userId, {
        type: 'JOB_MATCH', title: `${result.score}% match: ${job.title}`, body: job.company, link: `/jobs?job=${job.id}`, dedupeKey: `match:${job.id}`,
      });
    }
  }
}

/** The skill list, plus skills that the user's own experience and projects name. */
export function statedSkills(p: Pick<FullProfile, 'skills' | 'experience' | 'projects' | 'certifications'>): string[] {
  const text = [
    ...p.experience.flatMap((e) => [e.title, ...e.highlights]), ...p.projects.flatMap((x) => [x.description ?? '', x.technologies.join(', '), ...x.highlights]), ...p.certifications.map((c) => c.name),
  ].join('\n');
  return [...p.skills.map((s) => s.name), ...findSkills(text)];
}

/** Keeps the lines that matter for matching when a description is too long for the prompt. */
export function keyParts(description: string, limit: number): string {
  if (description.length <= limit) return description;
  const useful = /requir|qualif|experience|skill|responsib|you will|you['’]ll|must|years|stack|knowledge|proficien|familiar|degree/i;
  const lines = description.split('\n').map((l) => l.trim()).filter(Boolean);
  const ranked = lines.map((line, i) => ({ line, i, rank: useful.test(line) || line.startsWith('•') ? 0 : 1 })).sort((a, b) => a.rank - b.rank || a.i - b.i);
  const kept: typeof ranked = [];
  let size = 0;
  for (const r of ranked) {
    const line = r.line.slice(0, 260);
    if (size + line.length + 1 > limit) break;
    kept.push({ ...r, line });
    size += line.length + 1;
  }
  return kept.sort((a, b) => a.i - b.i).map((r) => r.line).join('\n');
}
