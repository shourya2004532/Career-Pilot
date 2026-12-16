import { Injectable } from '@nestjs/common';
import type { AutomationJob, Prisma } from '../generated/prisma/client.js';
import type { QueueJobType } from '../generated/prisma/enums.js';

export interface JobContext {
  job: AutomationJob;
  /** Aborts on cancellation, lost lease or shutdown. */
  signal: AbortSignal;
}

export type JobHandler = (ctx: JobContext) => Promise<Prisma.InputJsonObject | void>;

/** Feature modules register handlers here, so the worker does not import any feature. */
@Injectable()
export class JobRegistry {
  private readonly handlers = new Map<QueueJobType, JobHandler>();

  register(type: QueueJobType, handler: JobHandler): void {
    if (this.handlers.has(type)) throw new Error(`Two handlers for ${type}`);
    this.handlers.set(type, handler);
  }

  get(type: QueueJobType): JobHandler | undefined {
    return this.handlers.get(type);
  }
}
