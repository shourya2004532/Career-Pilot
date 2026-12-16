import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Never put secrets or document contents in metadata. A failed write is logged and does not block the action. */
  async record(entry: {
    action: string;
    userId?: string | null;
    entity?: string;
    entityId?: string;
    metadata?: Prisma.InputJsonObject;
    ip?: string;
  }): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          action: entry.action,
          userId: entry.userId ?? null,
          entity: entry.entity,
          entityId: entry.entityId,
          metadata: entry.metadata,
          ipAddress: entry.ip,
        },
      });
    } catch (e) {
      this.logger.error(`Audit write failed for ${entry.action}: ${e instanceof Error ? e.message : 'unknown'}`);
    }
  }
}
