/** An expected failure with a message that is safe to show to the user. */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export const notFound = (what: string) => new DomainError('NOT_FOUND', `${what} was not found.`, 404);

/** Retrying will not help, so the queue fails the job at once. */
export class PermanentJobError extends Error {}

/** The job stays queued without using up an attempt until `resumeAt` or until it is released. */
export class JobDeferredError extends Error {
  constructor(
    readonly waitingFor: string,
    readonly resumeAt: Date,
    message: string,
  ) {
    super(message);
  }
}

export class JobCancelledError extends Error {
  constructor() {
    super('Cancelled');
  }
}

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 1000);
