import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AiError } from '../ai/ai-provider.interface.js';
import { untrusted } from '../ai/ai-response-validator.js';
import { AiService } from '../ai/ai.service.js';
import { sha256 } from '../common/crypto.service.js';
import { errorMessage, PermanentJobError } from '../common/errors.js';
import { uniq } from '../common/text.js';
import type { Prisma } from '../generated/prisma/client.js';
import { TRANSIENT_RETRY, type WorkflowContext, WorkflowRunner } from '../langgraph/workflow-runner.service.js';
import { findSkills, skillKey } from '../matching/skills.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type FullProfile, profileFacts, ProfilesService } from '../profiles/profiles.service.js';
import { JobRegistry } from '../queue/job-registry.js';
import { StorageService } from '../storage/storage.service.js';
import { unsupportedClaims } from './fact-check.js';
import { mergeAiResult, numberedLines, parseByRules } from './resume-parser.js';
import { renderResume, type ResumeContent } from './resume-renderer.js';
import { aiResumeSchema, type ParsedResume, parsedResumeSchema, type Tailoring, tailoringSchema } from './resume.schemas.js';
import { extractResumeText } from './text-extraction.js';

const analysisInput = z.object({ versionId: z.uuid() });
const analysisOutput = z.object({ versionId: z.uuid(), parsed: parsedResumeSchema, parsedBy: z.string() });
const tailoringInput = z.object({ jobId: z.uuid() });
const tailoringOutput = z.object({ jobId: z.uuid(), resumeVersionId: z.uuid(), method: z.enum(['ai', 'rules']) });

type JobRow = { id: string; title: string; company: string; description: string };

@Injectable()
export class ResumeWorkflows implements OnModuleInit {
  private readonly logger = new Logger('Resumes');

  constructor(
    private readonly registry: JobRegistry,
    private readonly runner: WorkflowRunner,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly ai: AiService,
    private readonly profiles: ProfilesService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.registry.register('RESUME_ANALYSIS', async ({ job, signal }) => {
      const { versionId } = analysisInput.parse(job.payload);
      try {
        const out = await this.runner.run(
          { type: 'RESUME_ANALYSIS', userId: job.userId, jobId: job.id, subjectId: versionId, signal },
          { input: analysisInput, output: analysisOutput }, { versionId }, (ctx) => this.analysisGraph(ctx),
        );
        return { parsedBy: out.parsedBy };
      } catch (e) {
        if (!signal.aborted) {
          await this.prisma.resumeVersion.updateMany({
            where: { id: versionId, resume: { userId: job.userId } }, data: { parseStatus: 'FAILED', parseError: errorMessage(e) },
          });
        }
        throw e;
      }
    });
    this.registry.register('RESUME_TAILORING', async ({ job, signal }) => {
      const input = tailoringInput.parse(job.payload);
      const out = await this.runner.run(
        { type: 'RESUME_TAILORING', userId: job.userId, jobId: job.id, subjectId: input.jobId, signal },
        { input: tailoringInput, output: tailoringOutput }, input, (ctx) => this.tailoringGraph(ctx),
      );
      return { resumeVersionId: out.resumeVersionId, method: out.method };
    });
  }

  // ------------------------------------------------------------ analysis

  private analysisGraph(ctx: WorkflowContext) {
    const State = Annotation.Root({
      versionId: Annotation<string>,
      text: Annotation<string>,
      rules: Annotation<ParsedResume>,
      parsed: Annotation<ParsedResume>,
      parsedBy: Annotation<string>,
    });
    return new StateGraph(State)
      .addNode('extractText', async (s: typeof State.State) => {
        const version = await this.prisma.resumeVersion.findFirst({ where: { id: s.versionId, resume: { userId: ctx.userId } } });
        if (!version) throw new PermanentJobError('The resume was deleted.');
        if (version.extractedText) return { text: version.extractedText };
        const data = await this.storage.get(version.storageKey);
        const text = await extractResumeText(data, version.mimeType).catch((e: unknown) => {
          throw new PermanentJobError(errorMessage(e));
        });
        await this.prisma.resumeVersion.update({ where: { id: version.id }, data: { extractedText: text } });
        return { text };
      }, { retryPolicy: TRANSIENT_RETRY })
      .addNode('applyRules', (s) => {
        const rules = parseByRules(s.text);
        return { rules, parsed: rules, parsedBy: 'rules' };
      })
      .addNode('readWithAi', async (s) => {
        const lines = numberedLines(s.text);
        const numbered = lines.map((l, i) => `${i + 1}: ${l.slice(0, 240)}`).join('\n');
        try {
          const ai = await this.ai.generate({
            userId: ctx.userId, type: 'resume-extraction', executionId: ctx.executionId, signal: ctx.signal,
            instructions:
              'Extract facts from a resume. Copy names exactly as written. Use null when something is not stated; never guess. ' +
              'Refer to bullet points by line number instead of copying them.',
            input: untrusted('RESUME', numbered, 9000),
            cacheKey: sha256(numbered), schema: aiResumeSchema,
          });
          const { parsed, dropped } = mergeAiResult(s.text, s.rules, ai);
          if (dropped.length) this.logger.warn(`Dropped ${dropped.length} extracted value(s) that are not in the resume`);
          // Rules may find entries that the AI missed completely.
          if (!parsed.experience.length) parsed.experience = s.rules.experience;
          if (!parsed.education.length) parsed.education = s.rules.education;
          if (!parsed.certifications.length) parsed.certifications = s.rules.certifications;
          return { parsed, parsedBy: 'rules and AI' };
        } catch (e) {
          // The rules result is still useful, so an AI failure does not fail the analysis.
          if (e instanceof AiError && e.code !== 'ABORTED') return { parsedBy: `rules (AI: ${e.code.toLowerCase().replaceAll('_', ' ')})` };
          throw e;
        }
      })
      .addNode('save', async (s) => {
        await this.prisma.resumeVersion.update({
          where: { id: s.versionId },
          data: { parseStatus: 'PARSED', parseError: null, parsedData: s.parsed, parsedBy: s.parsedBy },
        });
        return {};
      })
      .addEdge(START, 'extractText')
      .addEdge('extractText', 'applyRules')
      .addConditionalEdges('applyRules', () => (this.ai.configured ? 'readWithAi' : 'save'), ['readWithAi', 'save'])
      .addEdge('readWithAi', 'save')
      .addEdge('save', END)
      .compile();
  }

  // ------------------------------------------------------------ tailoring

  private tailoringGraph(ctx: WorkflowContext) {
    const State = Annotation.Root({
      jobId: Annotation<string>,
      job: Annotation<JobRow>,
      profile: Annotation<FullProfile>,
      plan: Annotation<Tailoring | null>,
      rejected: Annotation<string[]>,
      content: Annotation<ResumeContent>,
      method: Annotation<'ai' | 'rules'>,
      resumeVersionId: Annotation<string>,
    });
    return new StateGraph(State)
      .addNode('load', async (s) => {
        const job = await this.prisma.job.findFirst({
          where: { id: s.jobId, userId: ctx.userId }, select: { id: true, title: true, company: true, description: true },
        });
        if (!job) throw new PermanentJobError('The job was deleted.');
        const profile = await this.profiles.get(ctx.userId);
        if (!profile.fullName || (!profile.experience.length && !profile.projects.length && !profile.education.length)) {
          throw new PermanentJobError('Add your name and at least one experience, project or education entry to your profile first.');
        }
        return { job, profile, plan: null, rejected: [] };
      })
      .addNode('selectWithAi', async (s) => {
        const facts = {
          ...profileFacts(s.profile),
          experience: s.profile.experience.map((e) => ({ id: e.id, title: e.title, company: e.company, bullets: e.highlights.map((h) => h.slice(0, 200)) })),
          projects: s.profile.projects.map((p) => ({ id: p.id, name: p.name, tech: p.technologies, bullets: p.highlights.map((h) => h.slice(0, 200)) })),
        };
        try {
          const plan = await this.ai.generate({
            userId: ctx.userId, type: 'resume-tailoring', executionId: ctx.executionId, signal: ctx.signal,
            instructions:
              'Choose which of the candidate’s existing facts to show for a job, and in which order. Write a short summary that uses only those facts. ' +
              'Do not add skills, figures, employers, titles or claims that are not in FACTS, even when the job asks for them.',
            input: `FACTS: ${JSON.stringify(facts).slice(0, 6000)}\nJOB TITLE: ${s.job.title.slice(0, 150)}\n${untrusted('JOB', s.job.description, 2500)}`,
            cacheKey: [facts, s.job.title, s.job.description.slice(0, 2500)], schema: tailoringSchema,
          });
          return { plan };
        } catch (e) {
          if (e instanceof AiError && e.code !== 'ABORTED') return { plan: null };
          throw e;
        }
      })
      .addNode('validateFacts', (s) => {
        const built = buildContent(s.profile, s.job, s.plan);
        return { content: built.content, rejected: built.rejected, method: s.plan ? ('ai' as const) : ('rules' as const) };
      })
      .addNode('renderAndSave', async (s) => {
        const pdf = await renderResume(s.content);
        const version = await this.saveGenerated(ctx.userId, s.job, pdf, {
          method: s.method, rejectedClaims: s.rejected, skills: s.content.skills, summary: s.content.summary,
          experienceIds: s.content.experience.map((e) => e.item.id), projectIds: s.content.projects.map((p) => p.item.id),
        });
        await this.notifications.notify(ctx.userId, {
          type: 'APPLICATION', title: `Tailored resume ready: ${s.job.title}, ${s.job.company}`, link: '/resumes', dedupeKey: `tailored:${version}`,
        });
        return { resumeVersionId: version };
      })
      .addEdge(START, 'load')
      .addConditionalEdges('load', () => (this.ai.configured ? 'selectWithAi' : 'validateFacts'), ['selectWithAi', 'validateFacts'])
      .addEdge('selectWithAi', 'validateFacts')
      .addEdge('validateFacts', 'renderAndSave')
      .addEdge('renderAndSave', END)
      .compile();
  }

  /** Generated files go to their own resume and storage area, so an original is never overwritten. */
  private async saveGenerated(userId: string, job: JobRow, pdf: Buffer, provenance: Prisma.InputJsonObject): Promise<string> {
    const storageKey = await this.storage.put('generated', userId, 'pdf', pdf);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Job" WHERE "id" = ${job.id}::uuid FOR UPDATE`;
        const resume =
          (await tx.resume.findFirst({ where: { userId, kind: 'GENERATED', targetJobId: job.id } })) ??
          (await tx.resume.create({ data: { userId, kind: 'GENERATED', targetJobId: job.id, name: `${job.title}, ${job.company}`.slice(0, 150) } }));
        const last = await tx.resumeVersion.aggregate({ where: { resumeId: resume.id }, _max: { version: true } });
        const version = await tx.resumeVersion.create({
          data: {
            resumeId: resume.id, version: (last._max.version ?? 0) + 1, storageKey, sizeBytes: pdf.length, sha256: sha256(pdf), mimeType: 'application/pdf',
            fileName: `${`${job.company} ${job.title}`.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80) || 'resume'}.pdf`,
            parseStatus: 'PARSED', parsedBy: 'generated', provenance,
          },
        });
        await tx.resume.update({ where: { id: resume.id }, data: { updatedAt: new Date() } });
        return version.id;
      });
    } catch (e) {
      await this.storage.delete(storageKey);
      throw e;
    }
  }
}

/**
 * Turns the plan into content. Ids, skills and bullet indexes that do not exist are ignored,
 * bullets are always the user's own words, and an unsupported summary is replaced by the profile's.
 */
export function buildContent(profile: FullProfile, job: Pick<JobRow, 'title' | 'company' | 'description'>, plan: Tailoring | null) {
  const wanted = new Set(findSkills(job.description, profile.skills.map((s) => s.name)).map(skillKey));
  const relevance = (text: string) => findSkills(text).filter((s) => wanted.has(skillKey(s))).length;
  const byName = new Map(profile.skills.map((s) => [skillKey(s.name), s.name]));
  const rejected: string[] = [];

  const planned = (plan?.skills ?? []).flatMap((s) => {
    const own = byName.get(skillKey(s));
    if (!own) rejected.push(s);
    return own ? [own] : [];
  });
  const rest = profile.skills.map((s) => s.name).sort((a, b) => Number(wanted.has(skillKey(b))) - Number(wanted.has(skillKey(a))));

  const order = <T extends { id: string }>(items: T[], ids: string[] | undefined): T[] => {
    const chosen = uniq(ids ?? []).flatMap((id) => items.filter((i) => i.id === id));
    return [...chosen, ...items.filter((i) => !chosen.includes(i))];
  };
  const bullets = (id: string, own: string[]): string[] => {
    const picked = uniq(plan?.highlights[id] ?? []).flatMap((i) => (own[i] ? [own[i]] : []));
    return picked.length ? picked : [...own].sort((a, b) => relevance(b) - relevance(a)).slice(0, 6);
  };

  let summary = profile.summary;
  if (plan?.summary) {
    const claims = unsupportedClaims(plan.summary, profile);
    if (claims.length) rejected.push(...claims);
    else summary = plan.summary;
  }
  const projects = order(profile.projects, plan?.projectIds);
  const content: ResumeContent = {
    profile, summary, skills: uniq([...planned, ...rest]),
    // Jobs stay in the user's own order: a resume that is out of date order reads as an error.
    experience: profile.experience.map((item) => ({ item, highlights: bullets(item.id, item.highlights) })),
    projects: (plan ? projects : [...projects].sort((a, b) => relevance(b.technologies.join(', ')) - relevance(a.technologies.join(', '))))
      .slice(0, 5).map((item) => ({ item, highlights: bullets(item.id, item.highlights) })),
  };
  return { content, rejected: uniq(rejected) };
}
