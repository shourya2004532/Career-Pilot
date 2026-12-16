import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { DomainError, PermanentJobError } from '../common/errors.js';
import type { JobSource } from '../generated/prisma/client.js';
import type { DiscoveredJob } from '../job-sources/job-source.types.js';
import { JobSourcesService } from '../job-sources/job-sources.service.js';
import { type WorkflowContext, WorkflowRunner } from '../langgraph/workflow-runner.service.js';
import { MatchingService } from '../matching/matching.service.js';
import { type Candidate, rejectReason } from '../matching/scoring.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JobRegistry } from '../queue/job-registry.js';
import { JobIngestService, toFacts } from './job-ingest.service.js';

const input = z.object({ sourceId: z.uuid().optional() });
const output = z.object({
  found: z.number(), kept: z.number(), created: z.number(), duplicates: z.number(), expired: z.number(),
  rejected: z.record(z.string(), z.number()), failures: z.array(z.object({ source: z.string(), message: z.string() })),
});

interface Fetched { source: JobSource; startedAt: Date; jobs: DiscoveredJob[]; kept: DiscoveredJob[] }

@Injectable()
export class DiscoveryWorkflow implements OnModuleInit {
  constructor(
    private readonly registry: JobRegistry,
    private readonly runner: WorkflowRunner,
    private readonly prisma: PrismaService,
    private readonly sources: JobSourcesService,
    private readonly ingest: JobIngestService,
    private readonly matching: MatchingService,
  ) {}

  onModuleInit(): void {
    this.registry.register('JOB_DISCOVERY', ({ job, signal }) =>
      this.runner.run({ type: 'JOB_DISCOVERY', userId: job.userId, jobId: job.id, signal }, { input, output }, input.parse(job.payload), (ctx) => this.graph(ctx)),
    );
  }

  private graph(ctx: WorkflowContext) {
    const State = Annotation.Root({
      sourceId: Annotation<string | undefined>,
      candidate: Annotation<Candidate>,
      targets: Annotation<JobSource[]>,
      fetched: Annotation<Fetched[]>,
      newIds: Annotation<string[]>,
      found: Annotation<number>, kept: Annotation<number>, created: Annotation<number>, duplicates: Annotation<number>, expired: Annotation<number>,
      rejected: Annotation<Record<string, number>>,
      failures: Annotation<{ source: string; message: string }[]>,
    });
    return new StateGraph(State)
      .addNode('loadCriteria', async (s) => {
        const { candidate } = await this.matching.candidate(ctx.userId);
        if (!candidate.roles.length && !candidate.keywords.length) throw new PermanentJobError('Add at least one role or keyword in Preferences first.');
        const targets = await this.prisma.jobSource.findMany({ where: { userId: ctx.userId, enabled: true, ...(s.sourceId ? { id: s.sourceId } : {}) } });
        if (!targets.length) throw new PermanentJobError('Add a job source first.');
        return { candidate, targets, fetched: [], newIds: [], found: 0, kept: 0, created: 0, duplicates: 0, expired: 0, rejected: {}, failures: [] };
      })
      // One source failing does not stop the others; the reason is kept on the source.
      .addNode('fetchSources', async (s) => {
        const fetched: Fetched[] = [];
        const failures: { source: string; message: string }[] = [];
        for (const source of s.targets) {
          ctx.signal.throwIfAborted();
          const startedAt = new Date();
          try {
            const jobs = await this.sources.adapter(source).discoverJobs({ roles: s.candidate.roles, keywords: s.candidate.keywords, locations: s.candidate.locations, signal: ctx.signal });
            fetched.push({ source, startedAt, jobs, kept: [] });
            await this.prisma.jobSource.updateMany({ where: { id: source.id }, data: { lastRunAt: startedAt, lastSuccessAt: startedAt, lastError: null, lastCount: jobs.length } });
          } catch (e) {
            if (ctx.signal.aborted) throw e;
            const message = e instanceof DomainError ? e.message : 'The source could not be reached.';
            failures.push({ source: source.name, message });
            await this.prisma.jobSource.updateMany({ where: { id: source.id }, data: { lastRunAt: startedAt, lastError: message } });
          }
        }
        if (!fetched.length) throw new Error(`No source could be read. ${failures.map((f) => `${f.source}: ${f.message}`).join(' ')}`);
        return { fetched, failures, found: fetched.reduce((n, f) => n + f.jobs.length, 0) };
      })
      .addNode('filter', (s) => {
        const rejected: Record<string, number> = {};
        const fetched = s.fetched.map((f) => ({
          ...f,
          kept: f.jobs.filter((job) => {
            const reason = rejectReason(toFacts(job), s.candidate);
            if (reason) rejected[reason] = (rejected[reason] ?? 0) + 1;
            return !reason;
          }),
        }));
        return { fetched, rejected, kept: fetched.reduce((n, f) => n + f.kept.length, 0) };
      })
      .addNode('store', async (s) => {
        const complete = new Set(this.sources.describe().filter((d) => d.complete).map((d) => d.type));
        const newIds: string[] = [];
        let [created, duplicates, expired] = [0, 0, 0];
        for (const f of s.fetched) {
          ctx.signal.throwIfAborted();
          const r = await this.ingest.ingest(ctx.userId, f.source, f.kept);
          newIds.push(...r.createdIds, ...r.changedIds);
          created += r.createdIds.length;
          duplicates += r.duplicates;
          if (complete.has(f.source.type)) {
            // Listed but filtered out is still open, so those are marked as seen first.
            const stillOpen = f.jobs.map((j) => j.externalId);
            await this.prisma.job.updateMany({ where: { userId: ctx.userId, sourceType: f.source.type, externalId: { in: stillOpen } }, data: { lastSeenAt: new Date() } });
            expired += await this.ingest.expireMissing(ctx.userId, f.source.id, f.startedAt);
          }
        }
        return { newIds, created, duplicates, expired };
      })
      .addNode('queueMatching', async (s) => {
        await this.matching.enqueue(ctx.userId, s.newIds);
        return {};
      })
      .addEdge(START, 'loadCriteria')
      .addEdge('loadCriteria', 'fetchSources')
      .addEdge('fetchSources', 'filter')
      .addEdge('filter', 'store')
      .addConditionalEdges('store', (s) => (s.newIds.length ? 'queueMatching' : END), ['queueMatching', END])
      .addEdge('queueMatching', END)
      .compile();
  }
}
