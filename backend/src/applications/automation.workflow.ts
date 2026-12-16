import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { type BrowserSession, BrowserService } from '../automation/browser.service.js';
import { analyzeForm } from '../automation/form-analyzer.js';
import { fillForm, invalidFields, type UploadFile } from '../automation/form-filler.js';
import { submitOnce, type SubmissionOutcome } from '../automation/submission.js';
import { errorMessage, PermanentJobError } from '../common/errors.js';
import { SafeHttpService } from '../common/safe-http.service.js';
import type { SubmissionStatus } from '../generated/prisma/enums.js';
import { type WorkflowContext, WorkflowRunner } from '../langgraph/workflow-runner.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { isUniqueViolation, PrismaService } from '../prisma/prisma.service.js';
import { JobRegistry } from '../queue/job-registry.js';
import { StorageService } from '../storage/storage.service.js';
import { ApplicationStatusService } from './application-status.service.js';
import { ApplicationsService } from './applications.service.js';
import { isBeforeApplying } from './status.js';

const input = z.object({ applicationId: z.uuid(), action: z.enum(['fill', 'submit']), approvedByUser: z.boolean() });
const output = z.object({ result: z.enum(['VERIFIED', 'UNCERTAIN', 'NOT_SUBMITTED', 'BLOCKED', 'FILLED_FOR_REVIEW']), reasons: z.array(z.string()) });
type Input = z.infer<typeof input>;
type Result = z.infer<typeof output>['result'];

/** Stops a run for a reason the user should see. Not an error: the application goes to Pending Review. */
class Blocked extends Error {
  constructor(readonly reasons: string[]) {
    super(reasons[0]);
  }
}

@Injectable()
export class AutomationWorkflow implements OnModuleInit {
  private readonly logger = new Logger('Automation');

  constructor(
    private readonly registry: JobRegistry,
    private readonly runner: WorkflowRunner,
    private readonly prisma: PrismaService,
    private readonly applications: ApplicationsService,
    private readonly statuses: ApplicationStatusService,
    private readonly browser: BrowserService,
    private readonly http: SafeHttpService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.registry.register('APPLICATION_AUTOMATION', async ({ job, signal }) => {
      const payload = input.parse(job.payload);
      await this.settleInterrupted(job.userId, payload.applicationId);
      const run = new AttemptRun();
      try {
        const out = await this.runner.run(
          { type: 'APPLICATION_AUTOMATION', userId: job.userId, jobId: job.id, subjectId: payload.applicationId, signal }, { input, output }, payload, (ctx) => this.graph(ctx, run),
        );
        return { result: out.result, reasons: out.reasons };
      } catch (e) {
        if (run.attemptId && !run.finished) await this.closeAfterError(job.userId, payload.applicationId, run, e);
        // After the click, an error says nothing about whether the form arrived. Never run it again.
        throw run.clicked ? new PermanentJobError(`Stopped after the form was sent: ${errorMessage(e)}`) : e;
      } finally {
        await run.session?.close();
      }
    });
  }

  /** A worker that died mid-run leaves an open attempt. Before the click it is safe to start again; after it, it is not. */
  private async settleInterrupted(userId: string, applicationId: string): Promise<void> {
    const where = { applicationId, application: { userId } };
    await this.prisma.applicationSubmissionAttempt.updateMany({
      where: { ...where, status: { in: ['STARTED', 'FILLED'] } }, data: { status: 'FAILED', finishedAt: new Date(), error: 'The run was interrupted before the form was sent.' },
    });
    const lost = await this.prisma.applicationSubmissionAttempt.updateMany({
      where: { ...where, status: 'SUBMITTING' }, data: { status: 'UNCERTAIN', finishedAt: new Date(), error: 'The run was interrupted while the form was being sent.' },
    });
    if (lost.count) {
      await this.toReview(userId, applicationId, ['The run was interrupted while the form was being sent. Check whether the employer received it.']);
      throw new PermanentJobError('An earlier attempt may have been received.');
    }
  }

  private graph(ctx: WorkflowContext, run: AttemptRun) {
    const State = Annotation.Root({
      applicationId: Annotation<string>,
      action: Annotation<Input['action']>,
      approvedByUser: Annotation<boolean>,
      outcome: Annotation<SubmissionOutcome>,
      result: Annotation<Result>,
      reasons: Annotation<string[]>,
    });
    type S = typeof State.State;
    const guarded = (step: (s: S) => Promise<Partial<S>>) => async (s: S): Promise<Partial<S>> => {
      try {
        return await step(s);
      } catch (e) {
        if (e instanceof Blocked) return { result: 'BLOCKED', reasons: e.reasons };
        throw e;
      }
    };
    const unlessBlocked = (next: string) => (s: S) => (s.result === 'BLOCKED' ? 'updateApplication' : next);

    return new StateGraph(State)
      .addNode('checkPermission', guarded(async (s) => {
        const { reasons, mode } = await this.applications.check(ctx.userId, s.applicationId, s.action, s.approvedByUser);
        if (reasons.length) throw new Blocked(reasons);
        try {
          const attempt = await this.prisma.applicationSubmissionAttempt.create({ data: { applicationId: s.applicationId, mode } });
          run.attemptId = attempt.id;
        } catch (e) {
          if (isUniqueViolation(e)) throw new Blocked(['Another attempt for this application exists.']);
          throw e;
        }
        return { reasons: [] };
      }))
      .addNode('fillForm', guarded(async (s) => {
        const app = await this.prisma.application.findFirstOrThrow({
          where: { id: s.applicationId, userId: ctx.userId }, include: { questions: { orderBy: { position: 'asc' } }, resumeVersion: true },
        });
        const url = this.http.assertAllowedUrl(app.applicationUrl ?? '');
        run.session = await this.browser.open(ctx.signal);
        const { page } = run.session;
        await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
        await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
        if (new URL(page.url()).host !== url.host) throw new Blocked([`The page moved to ${new URL(page.url()).host}, which you have not allowed.`]);
        const form = await analyzeForm(page);
        if (form.blockers.length) throw new Blocked(form.blockers);
        if (form.fingerprint !== app.formFingerprint) throw new Blocked(['The form changed after it was prepared. Prepare the application again.']);

        const resume: UploadFile | null = app.resumeVersion
          ? { name: app.resumeVersion.fileName, mimeType: app.resumeVersion.mimeType, buffer: await this.storage.get(app.resumeVersion.storageKey) } : null;
        const coverLetter: UploadFile | null = app.coverLetter ? { name: 'cover-letter.txt', mimeType: 'text/plain', buffer: Buffer.from(app.coverLetter, 'utf8') } : null;
        const failed = await fillForm(page, app.questions.map((q) => ({ key: q.fieldKey, label: q.label, fieldType: q.fieldType, options: q.options, answer: q.answer })), { resume, coverLetter });
        if (failed.length) throw new Blocked(failed.map((f) => `"${f.slice(0, 100)}" could not be filled in.`));
        const invalid = await invalidFields(page);
        if (invalid.length) throw new Blocked(invalid.map((f) => `The form does not accept the value for "${f}".`));
        await this.saveScreenshot(ctx.userId, run);
        await this.prisma.applicationSubmissionAttempt.update({ where: { id: run.attemptId! }, data: { status: 'FILLED', finalUrl: page.url() } });
        return {};
      }))
      .addNode('submit', guarded(async (s) => {
        // Checked a second time: permissions, answers and limits may have changed while the form was filled.
        const { reasons } = await this.applications.check(ctx.userId, s.applicationId, 'submit', s.approvedByUser, run.attemptId);
        if (reasons.length) throw new Blocked(reasons);
        const outcome = await submitOnce(run.session!.page, async () => {
          ctx.signal.throwIfAborted();
          // Recorded before the click, so a crash from here on is known to be uncertain.
          await this.prisma.applicationSubmissionAttempt.update({ where: { id: run.attemptId! }, data: { status: 'SUBMITTING', submitClickedAt: new Date() } });
          run.clicked = true;
        });
        return { outcome, result: outcome.status };
      }))
      .addNode('verifySubmission', async (s) => {
        await this.saveScreenshot(ctx.userId, run).catch((e: unknown) => this.logger.warn(`No screenshot: ${errorMessage(e)}`));
        const reasons = s.outcome.status === 'VERIFIED' ? [] : s.outcome.status === 'NOT_SUBMITTED'
          ? [s.outcome.signals.errorShown ? `The site showed: ${s.outcome.signals.errorShown}` : 'The form did not send anything.']
          : ['The site did not confirm the application. Check your email or the employer’s site, then say whether it was received.'];
        return { reasons };
      })
      .addNode('updateApplication', async (s) => {
        const result: Result = s.result ?? 'FILLED_FOR_REVIEW';
        await this.record(ctx.userId, s.applicationId, run, result, s.reasons, s.outcome);
        return { result };
      })
      .addEdge(START, 'checkPermission')
      .addConditionalEdges('checkPermission', unlessBlocked('fillForm'), ['fillForm', 'updateApplication'])
      .addConditionalEdges('fillForm', (s) => (s.result === 'BLOCKED' || s.action === 'fill' ? 'updateApplication' : 'submit'), ['submit', 'updateApplication'])
      .addConditionalEdges('submit', unlessBlocked('verifySubmission'), ['verifySubmission', 'updateApplication'])
      .addEdge('verifySubmission', 'updateApplication')
      .addEdge('updateApplication', END)
      .compile();
  }

  private async record(userId: string, applicationId: string, run: AttemptRun, result: Result, reasons: string[], outcome?: SubmissionOutcome): Promise<void> {
    const status: SubmissionStatus = result === 'FILLED_FOR_REVIEW' ? 'NOT_SUBMITTED' : result;
    const app = await this.prisma.application.findFirstOrThrow({ where: { id: applicationId, userId }, include: { job: true } });
    await this.prisma.$transaction(async (tx) => {
      if (run.attemptId) {
        await tx.applicationSubmissionAttempt.update({
          where: { id: run.attemptId },
          data: {
            status, finishedAt: new Date(), error: reasons[0] ?? null,
            ...(outcome ? { finalUrl: outcome.finalUrl, evidenceText: outcome.confirmationText, evidence: outcome.signals } : {}),
          },
        });
      }
      if (result === 'VERIFIED') {
        await this.statuses.change({ userId, applicationId, to: 'APPLIED', origin: 'AUTOMATION', note: `Submitted and confirmed: ${outcome?.confirmationText?.slice(0, 200) ?? ''}` }, tx);
      }
    });
    run.finished = true;
    if (result === 'BLOCKED' || result === 'UNCERTAIN' || result === 'NOT_SUBMITTED') await this.toReview(userId, applicationId, reasons);
    const name = `${app.job.title}, ${app.job.company}`;
    const titles: Record<Result, string> = {
      VERIFIED: `Application sent: ${name}`, UNCERTAIN: `Check this application: ${name}`, NOT_SUBMITTED: `Not sent: ${name}`, BLOCKED: `Your review is needed: ${name}`,
      FILLED_FOR_REVIEW: `Form filled for review: ${name}`,
    };
    await this.notifications.notify(userId, {
      type: result === 'VERIFIED' || result === 'FILLED_FOR_REVIEW' ? 'APPLICATION' : 'REVIEW_NEEDED', title: titles[result], body: reasons[0], link: `/applications/${applicationId}`,
    });
  }

  private async toReview(userId: string, applicationId: string, reasons: string[]): Promise<void> {
    const app = await this.prisma.application.findFirst({ where: { id: applicationId, userId } });
    if (!app || !isBeforeApplying(app.status)) return;
    if (app.status !== 'PENDING_REVIEW') await this.statuses.change({ userId, applicationId, to: 'PENDING_REVIEW', origin: 'AUTOMATION', note: reasons[0] });
    await this.prisma.application.update({ where: { id: applicationId }, data: { reviewReasons: reasons } });
  }

  private async closeAfterError(userId: string, applicationId: string, run: AttemptRun, e: unknown): Promise<void> {
    await this.prisma.applicationSubmissionAttempt.update({
      where: { id: run.attemptId! }, data: { status: run.clicked ? 'UNCERTAIN' : 'FAILED', finishedAt: new Date(), error: errorMessage(e) },
    });
    if (run.clicked) await this.toReview(userId, applicationId, ['The run stopped after the form was sent. Check whether the employer received it.']);
  }

  private async saveScreenshot(userId: string, run: AttemptRun): Promise<void> {
    const png = await run.session!.page.screenshot({ fullPage: true, timeout: 15_000 });
    const key = await this.storage.put('attachments', userId, 'png', png);
    const old = await this.prisma.applicationSubmissionAttempt.findUniqueOrThrow({ where: { id: run.attemptId! }, select: { screenshotKey: true } });
    await this.prisma.applicationSubmissionAttempt.update({ where: { id: run.attemptId! }, data: { screenshotKey: key } });
    if (old.screenshotKey) await this.storage.delete(old.screenshotKey);
  }
}

/** What must be known outside the graph to clean up after an error. */
class AttemptRun {
  attemptId?: string;
  session?: BrowserSession;
  clicked = false;
  finished = false;
}
