import { Injectable } from '@nestjs/common';
import { monthRange } from '../common/time.js';
import { Prisma } from '../generated/prisma/client.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { AiError } from './ai-provider.interface.js';

export interface BudgetState {
  month: string;
  limit: number;
  spent: number;
  remaining: number;
  warnAtPercent: number;
  resetsAt: Date;
}

@Injectable()
export class AiBudgetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async state(userId: string, db: Tx = this.prisma): Promise<BudgetState> {
    const [user, budget] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
      db.userBudget.findUniqueOrThrow({ where: { userId } }),
    ]);
    const month = monthRange(new Date(), user.timezone);
    // Every row counts, including reservations and timeouts, because those may have been billed.
    const sum = await db.aIUsageRecord.aggregate({
      where: { userId, createdAt: { gte: month.start, lt: month.end } }, _sum: { estimatedCost: true },
    });
    const limit = Number(budget.monthlyLimit);
    const spent = Number(sum._sum.estimatedCost ?? 0);
    return { month: month.key, limit, spent, remaining: Math.max(0, limit - spent), warnAtPercent: budget.warnAtPercent, resetsAt: month.end };
  }

  /**
   * Books the worst case before a request is sent. The lock makes concurrent requests
   * count each other's reservations, so together they cannot pass the limit.
   */
  async reserve(input: {
    userId: string; model: string; endpoint: string; requestType: string; worstCase: Prisma.Decimal; executionId?: string;
  }): Promise<string> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "UserBudget" WHERE "userId" = ${input.userId}::uuid FOR UPDATE`;
      const state = await this.state(input.userId, tx);
      const blocked = state.spent + Number(input.worstCase) > state.limit;
      const record = await tx.aIUsageRecord.create({
        data: {
          userId: input.userId, executionId: input.executionId, model: input.model, endpoint: input.endpoint, requestType: input.requestType,
          status: blocked ? 'BLOCKED' : 'RESERVED',
          estimatedCost: blocked ? 0 : input.worstCase,
          ...(blocked ? { errorCode: 'BUDGET_EXCEEDED', errorMessage: 'The monthly AI budget would be exceeded.' } : {}),
        },
      });
      return { id: record.id, blocked, state };
    });
    if (outcome.blocked) {
      await this.notifications.notify(input.userId, {
        type: 'AI_BUDGET',
        title: 'AI budget used up',
        body: `₹${outcome.state.spent.toFixed(2)} of ₹${outcome.state.limit.toFixed(2)} is used. AI tasks wait until the budget is raised or the month ends.`,
        link: '/ai',
        dedupeKey: `ai-budget-exhausted:${outcome.state.month}:${outcome.state.limit}`,
      });
      throw new AiError('BUDGET_EXCEEDED', 'The monthly AI budget is used up.');
    }
    return outcome.id;
  }

  async warnIfNeeded(userId: string): Promise<void> {
    const s = await this.state(userId);
    if (s.limit > 0 && s.spent >= (s.limit * s.warnAtPercent) / 100) {
      await this.notifications.notify(userId, {
        type: 'AI_BUDGET', title: `AI spending passed ${s.warnAtPercent}% of the budget`,
        body: `₹${s.spent.toFixed(2)} of ₹${s.limit.toFixed(2)} this month.`, link: '/ai',
        dedupeKey: `ai-budget-warning:${s.month}:${s.limit}`,
      });
    }
  }

  setLimit(userId: string, monthlyLimit: number, warnAtPercent: number) {
    return this.prisma.userBudget.update({ where: { userId }, data: { monthlyLimit, warnAtPercent } });
  }
}
