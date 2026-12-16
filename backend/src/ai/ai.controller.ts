import { Body, Controller, Get, HttpCode, Inject, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { ENV, type Env } from '../common/env.js';
import { DomainError } from '../common/errors.js';
import { type AuthUser, CurrentUser } from '../common/request-context.js';
import { pageQuery, reqText } from '../common/schemas.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { AIRequestStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QueueService } from '../queue/queue.service.js';
import { AiBudgetService } from './ai-budget.service.js';
import { AiCostService } from './ai-cost.service.js';
import { AiError, AiProvider } from './ai-provider.interface.js';
import { AiUsageService } from './ai-usage.service.js';
import { AiService } from './ai.service.js';

const usageQuery = z.object({ ...pageQuery, status: z.enum(AIRequestStatus).optional() });
const budgetSchema = z.object({ monthlyLimit: z.coerce.number().min(0).max(1_000_000), warnAtPercent: z.coerce.number().int().min(1).max(100).default(80) });
const priceSchema = z.object({ model: reqText(200), inputPerMillion: z.coerce.number().min(0).max(1e7), outputPerMillion: z.coerce.number().min(0).max(1e7) });
const modelsQuery = z.object({ search: z.string().trim().max(100).default('') });
const THROTTLE = { default: { limit: 10, ttl: 60_000 } };

const toDomain = (e: unknown): never => {
  if (e instanceof AiError) throw new DomainError(e.code, e.message, 502);
  throw e;
};

@Controller('ai')
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly provider: AiProvider,
    private readonly costs: AiCostService,
    private readonly budget: AiBudgetService,
    private readonly usage: AiUsageService,
    private readonly queue: QueueService,
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get('status')
  async status(@CurrentUser() user: AuthUser) {
    const { timezone } = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { timezone: true } });
    const [budget, month, prices, waiting] = await Promise.all([
      this.budget.state(user.id),
      this.usage.monthSummary(user.id, timezone),
      this.prisma.aIModelPricing.findMany({ orderBy: { model: 'asc' } }),
      this.prisma.automationJob.count({ where: { userId: user.id, waitingFor: 'AI_BUDGET' } }),
    ]);
    return {
      keySet: this.provider.configured, model: this.ai.model || null, configured: this.ai.configured, budget, month, prices, waitingTasks: waiting,
      limits: {
        maxInputTokens: this.env.AI_MAX_INPUT_TOKENS, maxOutputTokens: this.env.AI_MAX_OUTPUT_TOKENS, maxRetries: this.env.AI_MAX_RETRIES,
        costMultiplier: this.env.AI_COST_MULTIPLIER,
      },
    };
  }

  @Get('usage')
  list(@CurrentUser() user: AuthUser, @Query(new ZodPipe(usageQuery)) q: z.infer<typeof usageQuery>) {
    return this.usage.list(user.id, q.page, q.pageSize, q.status);
  }

  @Put('budget')
  async setBudget(@CurrentUser() user: AuthUser, @Body(new ZodPipe(budgetSchema)) dto: z.infer<typeof budgetSchema>) {
    await this.budget.setLimit(user.id, dto.monthlyLimit, dto.warnAtPercent);
    const released = await this.queue.release(user.id, 'AI_BUDGET');
    return { ...(await this.budget.state(user.id)), released };
  }

  @Put('prices')
  setPrice(@Body(new ZodPipe(priceSchema)) dto: z.infer<typeof priceSchema>) {
    return this.costs.setPrice(dto.model, dto.inputPerMillion, dto.outputPerMillion);
  }

  @Throttle(THROTTLE)
  @Get('models')
  async models(@Query(new ZodPipe(modelsQuery)) q: z.infer<typeof modelsQuery>) {
    const all = await this.provider.listModels().catch(toDomain);
    const needle = q.search.toLowerCase();
    return all
      .filter((m) => m.active && m.id.toLowerCase().includes(needle) && m.endpoints.some((e) => /chat[/_]completions|responses/.test(e)))
      .sort((a, b) => (a.outputPerMillion ?? Infinity) - (b.outputPerMillion ?? Infinity))
      .slice(0, 50);
  }

  /** Reads the catalogue, then sends one very small real request. Nothing is marked as working until this succeeds. */
  @Throttle(THROTTLE)
  @Post('test')
  @HttpCode(200)
  async test(@CurrentUser() user: AuthUser) {
    if (!this.ai.configured) throw new DomainError('NOT_CONFIGURED', 'Set AICREDITS_API_KEY and AICREDITS_MODEL on the server first.');
    const { info, endpoint } = await this.costs.verifyModel(this.ai.model).catch(toDomain);
    const save = (lastTestOk: boolean, lastTestMessage: string) =>
      this.prisma.aIModelPricing.updateMany({ where: { model: this.ai.model }, data: { lastTestedAt: new Date(), lastTestOk, lastTestMessage } });
    try {
      await this.ai.generate({
        userId: user.id, type: 'connection-test', instructions: 'This is a connection test. Reply with {"ok": true}.', input: 'Test.',
        cacheKey: Date.now(), schema: z.object({ ok: z.boolean() }),
      });
    } catch (e) {
      await save(false, e instanceof AiError ? e.message : 'The test failed.');
      return toDomain(e);
    }
    await save(true, `Answered through ${endpoint === 'chat' ? '/chat/completions' : '/responses'}`);
    return { ok: true, model: info.id, endpoint, inputPerMillion: info.inputPerMillion, outputPerMillion: info.outputPerMillion };
  }
}
