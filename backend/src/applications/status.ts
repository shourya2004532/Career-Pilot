import type { ApplicationStatus } from '../generated/prisma/enums.js';

const S = (...s: ApplicationStatus[]) => s;

/** Steps that make sense without an explanation. Anything else needs a correction with a note. */
export const TRANSITIONS: Record<ApplicationStatus, ApplicationStatus[]> = {
  SAVED: S('INTERESTED', 'PENDING_REVIEW', 'READY_TO_APPLY', 'APPLIED', 'WITHDRAWN', 'ON_HOLD'),
  INTERESTED: S('SAVED', 'PENDING_REVIEW', 'READY_TO_APPLY', 'APPLIED', 'WITHDRAWN', 'ON_HOLD'),
  PENDING_REVIEW: S('INTERESTED', 'READY_TO_APPLY', 'APPLIED', 'WITHDRAWN', 'ON_HOLD'),
  READY_TO_APPLY: S('PENDING_REVIEW', 'INTERESTED', 'APPLIED', 'WITHDRAWN', 'ON_HOLD'),
  APPLIED: S('ASSESSMENT', 'INTERVIEW', 'OFFER', 'REJECTED', 'WITHDRAWN', 'ON_HOLD'),
  ASSESSMENT: S('INTERVIEW', 'OFFER', 'REJECTED', 'WITHDRAWN', 'ON_HOLD'),
  INTERVIEW: S('ASSESSMENT', 'OFFER', 'REJECTED', 'WITHDRAWN', 'ON_HOLD'),
  OFFER: S('REJECTED', 'WITHDRAWN', 'ON_HOLD'),
  ON_HOLD: S('INTERESTED', 'PENDING_REVIEW', 'READY_TO_APPLY', 'APPLIED', 'ASSESSMENT', 'INTERVIEW', 'OFFER', 'REJECTED', 'WITHDRAWN'),
  REJECTED: S(),
  WITHDRAWN: S(),
};

export const canMove = (from: ApplicationStatus, to: ApplicationStatus): boolean => TRANSITIONS[from].includes(to);

export const BEFORE_APPLYING: ApplicationStatus[] = S('SAVED', 'INTERESTED', 'PENDING_REVIEW', 'READY_TO_APPLY', 'ON_HOLD');
export const isBeforeApplying = (s: ApplicationStatus): boolean => BEFORE_APPLYING.includes(s);
