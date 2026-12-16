import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { AiError } from '../ai/ai-provider.interface.js';
import { errorMessage, JobCancelledError, JobDeferredError } from '../common/errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { WorkflowType } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** What every node can use. Passed by closure when the graph is built for a run. */
export interface WorkflowContext {
  userId: string;
  executionId: string;
  signal: AbortSignal;
}

/** The part of a compiled LangGraph graph that the runner needs. */
interface RunnableGraph {
  stream(
    input: never,
    options: { streamMode: ('updates' | 'values')[]; signal: AbortSignal; recursionLimit: number },
  ): Promise<AsyncIterable<unknown>>;
}

export interface WorkflowMeta {
  type: WorkflowType;
  userId: string;
  jobId?: string;
  subjectId?: string;
  signal: AbortSignal;
}

interface Step {
  node: string;
  ms: number;
}

/** Retry a node once when the cause is likely to pass. AI calls have their own budgeted retries, so they are left out. */
export const TRANSIENT_RETRY = {
  maxAttempts: 2,
  initialInterval: 500,
  retryOn: (e: unknown): boolean =>
    !(e instanceof AiError) && e instanceof Error && /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|socket/i.test(`${e.message} ${e.cause instanceof Error ? e.cause.message : ''}`),
};

@Injectable()
export class WorkflowRunner {
  constructor(private readonly prisma: PrismaService) {}

  /** Validates input and output, records each step, and leaves a finished AgentExecution row in every case. */
  async run<I extends z.ZodType, O extends z.ZodType>(
    meta: WorkflowMeta,
    schemas: { input: I; output: O },
    input: z.input<I>,
    build: (ctx: WorkflowContext) => RunnableGraph,
  ): Promise<z.infer<O>> {
    const initial = schemas.input.parse(input);
    const execution = await this.prisma.agentExecution.create({
      data: { userId: meta.userId, workflow: meta.type, automationJobId: meta.jobId, subjectId: meta.subjectId },
    });
    const steps: Step[] = [];
    try {
      meta.signal.throwIfAborted();
      const graph = build({ userId: meta.userId, executionId: execution.id, signal: meta.signal });
      let last = Date.now();
      let state: unknown;
      const stream = await graph.stream(initial as never, { streamMode: ['updates', 'values'], signal: meta.signal, recursionLimit: 50 });
      for await (const event of stream) {
        const [mode, chunk] = event as ['updates' | 'values', Record<string, unknown>];
        if (mode === 'values') {
          state = chunk;
          continue;
        }
        for (const node of Object.keys(chunk)) steps.push({ node, ms: Date.now() - last });
        last = Date.now();
      }
      const output = schemas.output.parse(state);
      await this.finish(execution.id, { status: 'COMPLETED', steps });
      return output;
    } catch (e) {
      const cancelled = e instanceof JobCancelledError || (meta.signal.aborted && meta.signal.reason instanceof JobCancelledError);
      const deferred = e instanceof JobDeferredError;
      await this.finish(execution.id, {
        status: cancelled ? 'CANCELLED' : deferred ? 'COMPLETED' : 'FAILED', steps, error: cancelled ? null : errorMessage(e),
      });
      throw e;
    }
  }

  private async finish(id: string, data: { status: 'COMPLETED' | 'FAILED' | 'CANCELLED'; steps: Step[]; error?: string | null }): Promise<void> {
    await this.prisma.agentExecution.update({
      where: { id }, data: { status: data.status, error: data.error, steps: data.steps as unknown as Prisma.InputJsonValue, finishedAt: new Date() },
    });
  }
}
