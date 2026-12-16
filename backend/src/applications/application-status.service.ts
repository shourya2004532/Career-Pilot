import { Injectable } from '@nestjs/common';
import { DomainError, notFound } from '../common/errors.js';
import type { Application } from '../generated/prisma/client.js';
import type { ApplicationStatus, ChangeOrigin } from '../generated/prisma/enums.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { canMove } from './status.js';

export interface StatusChange {
  userId: string;
  applicationId: string;
  to: ApplicationStatus;
  origin: ChangeOrigin;
  note?: string;
  /** The user states that the recorded status was wrong, so the usual order does not apply. */
  correction?: boolean;
  appliedAt?: Date;
}

/** The only place that changes an application's status, so no change can miss the history. */
@Injectable()
export class ApplicationStatusService {
  constructor(private readonly prisma: PrismaService) {}

  change(c: StatusChange, db?: Tx): Promise<Application> {
    return db ? this.apply(db, c) : this.prisma.$transaction((tx) => this.apply(tx, c));
  }

  private async apply(tx: Tx, c: StatusChange): Promise<Application> {
    await tx.$queryRaw`SELECT 1 FROM "Application" WHERE "id" = ${c.applicationId}::uuid FOR UPDATE`;
    const app = await tx.application.findFirst({ where: { id: c.applicationId, userId: c.userId } });
    if (!app) throw notFound('That application');
    if (app.status === c.to) return app;
    if (c.correction) {
      if (!c.note?.trim()) throw new DomainError('NOTE_REQUIRED', 'Say why the status is being corrected.');
    } else if (!canMove(app.status, c.to)) {
      throw new DomainError('INVALID_TRANSITION', `An application cannot move from ${label(app.status)} to ${label(c.to)} directly. Use a correction if the current status is wrong.`, 409);
    }
    await tx.applicationHistory.create({
      data: { applicationId: app.id, fromStatus: app.status, toStatus: c.to, origin: c.origin, note: c.correction ? `Correction: ${c.note}` : c.note },
    });
    return tx.application.update({
      where: { id: app.id },
      data: {
        status: c.to,
        ...(c.to === 'APPLIED' && !app.appliedAt ? { appliedAt: c.appliedAt ?? new Date() } : {}),
        ...(c.to === 'PENDING_REVIEW' ? {} : { reviewReasons: [] }),
      },
    });
  }
}

const label = (s: string) => s.toLowerCase().replaceAll('_', ' ');
