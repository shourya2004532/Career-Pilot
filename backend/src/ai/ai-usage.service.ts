import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { AIRequestStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { monthRange } from '../common/time.js';

@Injectable()
export class AiUsageService {
  constructor(private readonly prisma: PrismaService) {}

  /** Replaces a reservation with what happened. */
  async settle(id: string, data: {
    status: AIRequestStatus; inputTokens?: number; outputTokens?: number; estimatedCost?: Prisma.Decimal | number; latencyMs?: number;
    errorCode?: string; errorMessage?: string;
  }): Promise<void> {
    await this.prisma.aIUsageRecord.update({ where: { id }, data });
  }

  async cached(userId: string, model: string, requestType: string, executionId?: string): Promise<void> {
    await this.prisma.aIUsageRecord.create({ data: { userId, model, requestType, executionId, status: 'CACHED' } });
  }

  async list(userId: string, page: number, pageSize: number, status?: AIRequestStatus) {
    const where = { userId, ...(status ? { status } : {}) };
    const [items, total] = await Promise.all([
      this.prisma.aIUsageRecord.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.aIUsageRecord.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async monthSummary(userId: string, timezone: string) {
    const { start, end } = monthRange(new Date(), timezone);
    const where = { userId, createdAt: { gte: start, lt: end } };
    const [byType, byStatus] = await Promise.all([
      this.prisma.aIUsageRecord.groupBy({
        by: ['requestType'], where, _sum: { estimatedCost: true, inputTokens: true, outputTokens: true }, _count: true,
      }),
      this.prisma.aIUsageRecord.groupBy({ by: ['status'], where, _count: true }),
    ]);
    return {
      byType: byType.map((t) => ({
        requestType: t.requestType, requests: t._count, cost: Number(t._sum.estimatedCost ?? 0),
        inputTokens: t._sum.inputTokens ?? 0, outputTokens: t._sum.outputTokens ?? 0,
      })),
      byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
    };
  }
}
