import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { AiError } from '../ai/ai-provider.interface.js';
import { untrusted } from '../ai/ai-response-validator.js';
import { AiService } from '../ai/ai.service.js';
import { BrowserService } from '../automation/browser.service.js';
import { analyzeForm, type FormAnalysis } from '../automation/form-analyzer.js';
import { answerFromProfile, answerIssue, classifyQuestion, HIGH_IMPACT, matchOption, suggestionFor } from '../automation/questions.js';
import { reasonsAgainst } from '../automation/permission.js';
import { ENV, type Env } from '../common/env.js';
import { DomainError, errorMessage, PermanentJobError } from '../common/errors.js';
import { SafeHttpService } from '../common/safe-http.service.js';
import { normalize } from '../common/text.js';
import type { Application, Job, JobPreference } from '../generated/prisma/client.js';
import type { AnswerSource, AutomationMode, QuestionCategory } from '../generated/prisma/enums.js';
import { type WorkflowContext, WorkflowRunner } from '../langgraph/workflow-runner.service.js';
import { MatchingService } from '../matching/matching.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type FullProfile, profileFacts, ProfilesService } from '../profiles/profiles.service.js';
import { JobRegistry } from '../queue/job-registry.js';
import { QueueService } from '../queue/queue.service.js';
import { unsupportedClaims } from '../resumes/fact-check.js';
import { ApplicationStatusService } from './application-status.service.js';
import { isBeforeApplying } from './status.js';

const input = z.object({ applicationId: z.uuid() });
const output = z.object({ status: z.enum(['READY_TO_APPLY', 'PENDING_REVIEW']), reasons: z.array(z.string()), questions: z.array(z.unknown()) });

interface Draft {
  key: string; label: string; fieldType: string; options: string[]; required: boolean; category: QuestionCategory; highImpact: boolean;
  answer: string | null; source: AnswerSource; suggestion: string | null; issue: string | null;
}

const answersSchema = z.object({
  answers: z.array(z.object({
    n: z.number().int().min(1),
    personal: z.boolean().describe('true when the question is about pay, work permission, visa, moving, dates, law, health, identity or consent'),
    answer: z.string().max(900).nullable().describe('null when FACTS do not support an answer'),
  })).max(12),
});
const letterSchema = z.object({ letter: z.string().max(1800) });

@Injectable()
export class PreparationWorkflow implements OnModuleInit {
  private readonly logger = new Logger('Preparation');

  constructor(
    private readonly registry: JobRegistry,
    private readonly runner: WorkflowRunner,
    private readonly prisma: PrismaService,
    private readonly profiles: ProfilesService,
    private readonly browser: BrowserService,
    private readonly http: SafeHttpService,
    private readonly ai: AiService,
    private readonly statuses: ApplicationStatusService,
    private readonly queue: QueueService,
    private readonly notifications: NotificationsService,
    private readonly matching: MatchingService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.registry.register('APPLICATION_PREPARATION', async ({ job, signal }) => {
      const payload = input.parse(job.payload);
      const out = await this.runner.run(
        { type: 'APPLICATION_PREPARATION', userId: job.userId, jobId: job.id, subjectId: payload.applicationId, signal }, { input, output }, payload, (ctx) => this.graph(ctx),
      );
      return { status: out.status, reasons: out.reasons };
    });
    this.matching.onMatched((userId, jobIds) => this.considerAutomatic(userId, jobIds));
  }

  /** Automatic mode: starts an application for strong matches on sites where the user allowed submitting. */
  private async considerAutomatic(userId: string, jobIds: string[]): Promise<void> {
    const pref = await this.prisma.jobPreference.findUniqueOrThrow({ where: { userId } });
    if (!this.env.AUTOMATION_ENABLED || pref.automationMode !== 'AUTOMATIC' || !pref.automaticConsentAt) return;
    const hosts = new Set((await this.prisma.automationHostPermission.findMany({ where: { userId, level: 'SUBMIT' } })).map((h) => h.host));
    const jobs = await this.prisma.job.findMany({
      where: { id: { in: jobIds }, userId, status: 'ACTIVE', application: { is: null }, match: { score: { gte: pref.autoApplyMinScore } } },
      orderBy: { match: { score: 'desc' } }, take: pref.maxApplicationsPerDay,
    });
    for (const job of jobs) {
      const url = job.applyUrl ?? job.url;
      if (!url || !URL.canParse(url) || !hosts.has(new URL(url).host.toLowerCase())) continue;
      const created = await this.prisma.application.createMany({ data: [{ userId, jobId: job.id, status: 'INTERESTED', source: job.sourceType, applicationUrl: url }], skipDuplicates: true });
      if (!created.count) continue;
      const app = await this.prisma.application.findUniqueOrThrow({ where: { jobId: job.id } });
      await this.prisma.applicationHistory.create({ data: { applicationId: app.id, toStatus: 'INTERESTED', origin: 'AUTOMATION', note: 'Selected by automatic mode' } });
      await this.queue.enqueueUnlessOpen(app.id, { userId, type: 'APPLICATION_PREPARATION', payload: { applicationId: app.id } });
    }
  }

  private graph(ctx: WorkflowContext) {
    const State = Annotation.Root({
      applicationId: Annotation<string>,
      app: Annotation<Application & { job: Job }>,
      pref: Annotation<JobPreference>,
      profile: Annotation<FullProfile>,
      resumeVersionId: Annotation<string | null>,
      form: Annotation<FormAnalysis | null>,
      questions: Annotation<Draft[]>,
      coverLetter: Annotation<{ text: string; by: AnswerSource } | null>,
      reasons: Annotation<string[]>,
      status: Annotation<'READY_TO_APPLY' | 'PENDING_REVIEW'>,
    });
    return new StateGraph(State)
      .addNode('checkEligibility', async (s) => {
        const app = await this.prisma.application.findFirst({ where: { id: s.applicationId, userId: ctx.userId }, include: { job: true } });
        if (!app) throw new PermanentJobError('The application was deleted.');
        if (!isBeforeApplying(app.status)) throw new PermanentJobError('The application was already sent or closed.');
        const pref = await this.prisma.jobPreference.findUniqueOrThrow({ where: { userId: ctx.userId } });
        const reasons: string[] = [];
        if (app.job.status === 'EXPIRED') reasons.push('The job is no longer listed.');
        return { app, pref, reasons, form: null, questions: [], coverLetter: null };
      })
      .addNode('validateProfile', async (s) => {
        const profile = await this.profiles.get(ctx.userId);
        const { missing } = this.profiles.completeness(profile);
        return { profile, reasons: missing.length ? [...s.reasons, `Your profile is missing: ${missing.join(', ').toLowerCase()}.`] : s.reasons };
      })
      .addNode('selectResume', async (s) => {
        // The user's choice first, then a resume tailored to this job, then the default one.
        const version = s.app.resumeVersionId
          ? { id: s.app.resumeVersionId }
          : ((await this.prisma.resumeVersion.findFirst({ where: { resume: { userId: ctx.userId, targetJobId: s.app.jobId } }, orderBy: { createdAt: 'desc' } })) ??
            (await this.prisma.resumeVersion.findFirst({ where: { resume: { userId: ctx.userId, isDefault: true } }, orderBy: { version: 'desc' } })));
        return { resumeVersionId: version?.id ?? null, reasons: version ? s.reasons : [...s.reasons, 'Upload a resume, or create a tailored one.'] };
      })
      .addNode('analyzeForm', async (s) => {
        try {
          const form = await this.readForm(ctx, s.app);
          return { form, reasons: [...s.reasons, ...form.blockers] };
        } catch (e) {
          if (ctx.signal.aborted) throw e;
          this.logger.warn(`Form analysis failed: ${errorMessage(e)}`);
          return { reasons: [...s.reasons, e instanceof DomainError ? e.message : 'The application form could not be read. Open the job and apply by hand, or try again.'] };
        }
      })
      .addNode('classifyQuestions', async (s) => {
        const previous = new Map((await this.prisma.applicationQuestion.findMany({ where: { applicationId: s.app.id } })).map((q) => [q.fieldKey, q]));
        const saved = new Map((await this.prisma.savedAnswer.findMany({ where: { userId: ctx.userId } })).map((a) => [a.normalizedQuestion, a.answer]));
        const questions = (s.form?.fields ?? []).map((f): Draft => {
          const category = classifyQuestion(f.label, f.fieldType);
          const highImpact = HIGH_IMPACT.has(category);
          const base = { key: f.key, label: f.label, fieldType: f.fieldType, options: f.options, required: f.required, category, highImpact, suggestion: suggestionFor(category, s.profile), issue: null };
          const before = previous.get(f.key);
          if (before?.answerSource === 'USER' && before.answer && normalize(before.label) === normalize(f.label)) return { ...base, answer: before.answer, source: 'USER' };
          const stored = saved.get(normalize(f.label));
          if (stored) return { ...base, answer: stored, source: 'SAVED_ANSWER' };
          if (highImpact) return { ...base, answer: null, source: 'NONE' };
          if (f.fieldType === 'file') return { ...base, answer: category === 'RESUME' ? 'resume' : category === 'COVER_LETTER' ? 'cover-letter' : null, source: 'PROFILE' };
          const fact = answerFromProfile(f.label, category, s.profile);
          const answer = fact && f.options.length ? matchOption(fact, f.options) : fact;
          return { ...base, answer, source: answer ? 'PROFILE' : 'NONE' };
        });
        return { questions };
      })
      .addNode('writeCoverLetter', async (s) => {
        if (s.app.coverLetterBy === 'USER' && s.app.coverLetter) return { coverLetter: { text: s.app.coverLetter, by: 'USER' as const } };
        return { coverLetter: await this.coverLetter(ctx, s.profile, s.app.job) };
      })
      .addNode('generateAnswers', async (s) => ({ questions: await this.generateAnswers(ctx, s.questions, s.profile, s.app.job, s.coverLetter?.text ?? null) }))
      .addNode('validateAnswers', (s) => ({ questions: s.questions.map((q) => ({ ...q, issue: answerIssue(q) })) }))
      .addNode('save', async (s) => {
        const issues = s.questions.filter((q) => q.issue).map((q) => `"${q.label.slice(0, 100)}": ${q.issue}`);
        const reasons = [...s.reasons, ...issues];
        const status = reasons.length ? ('PENDING_REVIEW' as const) : ('READY_TO_APPLY' as const);
        await this.prisma.$transaction(async (tx) => {
          await tx.applicationQuestion.deleteMany({ where: { applicationId: s.app.id } });
          await tx.applicationQuestion.createMany({
            data: s.questions.map((q, position) => ({
              applicationId: s.app.id, fieldKey: q.key, label: q.label, fieldType: q.fieldType, options: q.options, required: q.required, category: q.category, highImpact: q.highImpact,
              answer: q.answer, answerSource: q.answer ? q.source : 'NONE', suggestion: q.suggestion, issue: q.issue, approved: !q.issue && (q.source === 'USER' || q.source === 'SAVED_ANSWER'), position,
            })),
          });
          if (s.app.status !== status) {
            await this.statuses.change({ userId: ctx.userId, applicationId: s.app.id, to: status, origin: 'AUTOMATION', note: reasons.length ? 'Prepared, with points to review' : 'Prepared' }, tx);
          }
          await tx.application.update({
            where: { id: s.app.id },
            data: {
              resumeVersionId: s.resumeVersionId, coverLetter: s.coverLetter?.text ?? null, coverLetterBy: s.coverLetter?.by ?? 'NONE', reviewReasons: reasons,
              formFingerprint: s.form?.fields.length ? s.form.fingerprint : null, preparedAt: new Date(),
            },
          });
        });
        return { status, reasons };
      })
      .addNode('continueOrAsk', async (s) => {
        const name = `${s.app.job.title}, ${s.app.job.company}`;
        if (s.status === 'READY_TO_APPLY' && s.pref.automationMode === 'AUTOMATIC' && s.pref.automaticConsentAt && s.form) {
          await this.queue.enqueueUnlessOpen(s.app.id, {
            userId: ctx.userId, type: 'APPLICATION_AUTOMATION', payload: { applicationId: s.app.id, action: 'submit', approvedByUser: false }, maxAttempts: 2,
          });
        } else {
          const ready = s.status === 'READY_TO_APPLY';
          await this.notifications.notify(ctx.userId, {
            type: ready ? 'APPLICATION' : 'REVIEW_NEEDED', title: ready ? `Ready to apply: ${name}` : `Your review is needed: ${name}`, body: s.reasons[0], link: `/applications/${s.app.id}`,
          });
        }
        return {};
      })
      .addEdge(START, 'checkEligibility')
      .addEdge('checkEligibility', 'validateProfile')
      .addEdge('validateProfile', 'selectResume')
      .addConditionalEdges('selectResume', async (s) => ((await this.mayReadForm(ctx.userId, s.app, s.pref.automationMode)) ? 'analyzeForm' : 'writeCoverLetter'), ['analyzeForm', 'writeCoverLetter'])
      .addEdge('analyzeForm', 'classifyQuestions')
      .addEdge('classifyQuestions', 'writeCoverLetter')
      .addEdge('writeCoverLetter', 'generateAnswers')
      .addEdge('generateAnswers', 'validateAnswers')
      .addEdge('validateAnswers', 'save')
      .addEdge('save', 'continueOrAsk')
      .addEdge('continueOrAsk', END)
      .compile();
  }

  /** Reading a form opens the page in a browser, so it needs the same site permission as filling it. */
  private async mayReadForm(userId: string, app: Application, mode: AutomationMode): Promise<boolean> {
    const host = app.applicationUrl && URL.canParse(app.applicationUrl) ? new URL(app.applicationUrl).host.toLowerCase() : null;
    const permission = host ? await this.prisma.automationHostPermission.findUnique({ where: { userId_host: { userId, host } } }) : null;
    return !reasonsAgainst({
      automationEnabled: this.env.AUTOMATION_ENABLED, mode, automaticConsent: true, approvedByUser: true, action: 'fill', applyUrl: app.applicationUrl, hostLevel: permission?.level ?? null,
      status: app.status, hasResume: true, openIssues: [], attempts: [], submittedToday: 0, dailyLimit: 1, score: null, minScore: 0,
    }).length;
  }

  private async readForm(ctx: WorkflowContext, app: Application): Promise<FormAnalysis> {
    const url = this.http.assertAllowedUrl(app.applicationUrl!);
    const session = await this.browser.open(ctx.signal);
    try {
      const response = await session.page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
      await session.page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
      if (response && response.status() >= 400) return { fields: [], blockers: [`The application page answered with HTTP ${response.status()}.`], fingerprint: '' };
      if (new URL(session.page.url()).host !== url.host) return { fields: [], blockers: [`The application page moved to ${new URL(session.page.url()).host}, which you have not allowed.`], fingerprint: '' };
      return await analyzeForm(session.page);
    } finally {
      await session.close();
    }
  }

  private async coverLetter(ctx: WorkflowContext, profile: FullProfile, job: Job): Promise<{ text: string; by: AnswerSource } | null> {
    if (this.ai.configured) {
      try {
        const facts = profileFacts(profile, 4);
        const reply = await this.ai.generate({
          userId: ctx.userId, type: 'cover-letter', executionId: ctx.executionId, signal: ctx.signal,
          instructions:
            'Write a cover letter body of 120 to 180 words in plain, direct English. Use only FACTS about the candidate. Never claim a skill, figure, employer, certificate or year that is not in FACTS. ' +
            'Do not mention pay, visas, notice periods or relocation. No address block and no signature.',
          input: `FACTS: ${JSON.stringify(facts).slice(0, 4000)}\nROLE: ${job.title.slice(0, 150)} at ${job.company.slice(0, 100)}\n${untrusted('JOB', job.description, 2500)}`,
          cacheKey: [facts, job.title, job.company, job.description.slice(0, 2500)], schema: letterSchema,
        });
        const claims = unsupportedClaims(reply.letter, profile, [job.title, job.company]);
        if (!claims.length) return { text: `${reply.letter.trim()}\n\n${profile.fullName ?? ''}`.trim(), by: 'AI' };
        this.logger.warn(`A generated cover letter was rejected for ${claims.length} unsupported claim(s)`);
      } catch (e) {
        if (!(e instanceof AiError) || e.code === 'ABORTED') throw e;
      }
    }
    return plainLetter(profile, job);
  }

  private async generateAnswers(ctx: WorkflowContext, questions: Draft[], profile: FullProfile, job: Job, letter: string | null): Promise<Draft[]> {
    const withLetter = questions.map((q) => (q.category === 'COVER_LETTER' && q.fieldType !== 'file' && !q.answer && letter ? { ...q, answer: letter, source: 'AI' as const } : q));
    const open = withLetter.filter((q) => !q.answer && !q.highImpact && ['text', 'textarea', 'select', 'radio'].includes(q.fieldType) && ['MOTIVATION', 'EXPERIENCE', 'EDUCATION', 'UNKNOWN'].includes(q.category)).slice(0, 12);
    if (!open.length || !this.ai.configured) return withLetter;
    const facts = profileFacts(profile, 4);
    const asked = open.map((q, i) => `${i + 1}. ${q.label.slice(0, 300)}${q.options.length ? ` Choices: ${q.options.slice(0, 15).join(' | ').slice(0, 400)}` : ''}`).join('\n');
    try {
      const reply = await this.ai.generate({
        userId: ctx.userId, type: 'application-answers', executionId: ctx.executionId, signal: ctx.signal,
        instructions:
          'Answer job application questions for the candidate, in the first person, using only FACTS. For a question with choices, copy one choice exactly. ' +
          'Use null when FACTS do not give the answer. Set personal to true for anything about pay, work permission, visa, moving, dates, law, health, identity or consent, and then always use null.',
        input: `FACTS: ${JSON.stringify(facts).slice(0, 3500)}\nROLE: ${job.title.slice(0, 150)} at ${job.company.slice(0, 100)}\n${untrusted('QUESTIONS', asked, 4000)}`,
        cacheKey: [facts, job.title, job.company, asked], schema: answersSchema,
      });
      const byKey = new Map<string, Draft>();
      for (const a of reply.answers) {
        const q = open[a.n - 1];
        if (!q) continue;
        if (a.personal) byKey.set(q.key, { ...q, highImpact: true });
        else if (a.answer?.trim() && !unsupportedClaims(a.answer, profile, [job.title, job.company, ...q.options]).length) byKey.set(q.key, { ...q, answer: a.answer.trim(), source: 'AI' });
      }
      return withLetter.map((q) => byKey.get(q.key) ?? q);
    } catch (e) {
      if (e instanceof AiError && e.code !== 'ABORTED') return withLetter;
      throw e;
    }
  }
}

/** A short letter made only of profile facts, for when AI is off, out of budget, or was rejected. */
export function plainLetter(p: FullProfile, job: Pick<Job, 'title' | 'company'>): { text: string; by: AnswerSource } | null {
  if (!p.fullName) return null;
  const recent = p.experience[0];
  const lines = [
    `Dear ${job.company} hiring team,`,
    `I am applying for the ${job.title} role.${recent ? ` ${recent.isCurrent ? 'I currently work' : 'I worked'} as ${recent.title} at ${recent.company}.` : ''}${p.skills.length ? ` My skills include ${p.skills.slice(0, 6).map((s) => s.name).join(', ')}.` : ''}`,
    recent?.highlights[0] ? `One example from that work: ${recent.highlights[0]}` : '',
    'My resume has the details. I would welcome a conversation about the role.',
    p.fullName,
  ];
  return { text: lines.filter(Boolean).join('\n\n'), by: 'PROFILE' };
}
