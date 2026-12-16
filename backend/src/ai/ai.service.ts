import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { sha256 } from '../common/crypto.service.js';
import { ENV, type Env } from '../common/env.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AiBudgetService } from './ai-budget.service.js';
import { AiCostService, estimateTokens } from './ai-cost.service.js';
import { AiError, AiProvider } from './ai-provider.interface.js';
import { parseAiJson, UNTRUSTED_RULE } from './ai-response-validator.js';
import { AiUsageService } from './ai-usage.service.js';

export interface AiRequest<T extends z.ZodType> {
  userId: string;
  /** Shown on the AI activity page, for example "job-match". */
  type: string;
  instructions: string;
  input: string;
  /** What the cache key is based on. Needed because untrusted() adds a random marker to the input. */
  cacheKey: unknown;
  schema: T;
  maxOutputTokens?: number;
  executionId?: string;
  signal?: AbortSignal;
}

const CACHE_DAYS = 30;

/** Every AI call goes through here: validation, budget, cache, retries and accounting in one place. */
@Injectable()
export class AiService {
  private readonly logger = new Logger('AI');
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly provider: AiProvider,
    private readonly costs: AiCostService,
    private readonly budget: AiBudgetService,
    private readonly usage: AiUsageService,
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  get model(): string {
    return this.env.AICREDITS_MODEL;
  }

  get configured(): boolean {
    return this.provider.configured && Boolean(this.model);
  }

  async generate<T extends z.ZodType>(req: AiRequest<T>): Promise<z.infer<T>> {
    if (!this.configured) throw new AiError('NOT_CONFIGURED', 'AI is not configured. Set AICREDITS_API_KEY and AICREDITS_MODEL.');
    const key = sha256(JSON.stringify([req.userId, this.model, req.type, req.instructions, req.cacheKey, z.toJSONSchema(req.schema, { io: 'input' })]));

    const running = this.inFlight.get(key) as Promise<z.infer<T>> | undefined;
    if (running) return running;
    const promise = this.execute(req, key).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, promise);
    return promise;
  }

  private async execute<T extends z.ZodType>(req: AiRequest<T>, key: string): Promise<z.infer<T>> {
    const hit = await this.prisma.aIResponseCache.findFirst({ where: { key, userId: req.userId, expiresAt: { gt: new Date() } } });
    if (hit) {
      const parsed = req.schema.safeParse(hit.response);
      if (parsed.success) {
        await this.usage.cached(req.userId, this.model, req.type, req.executionId);
        return parsed.data;
      }
    }

    const price = await this.costs.priceFor(this.model);
    const endpoint = this.costs.endpointFor(price.endpoints);
    const maxOutputTokens = Math.min(req.maxOutputTokens ?? this.env.AI_MAX_OUTPUT_TOKENS, this.env.AI_MAX_OUTPUT_TOKENS);
    const system = [
      req.instructions, UNTRUSTED_RULE,
      `Reply with one JSON object and nothing else. It must match this JSON Schema: ${JSON.stringify(compactSchema(req.schema))}`,
    ].join('\n');

    let correction = '';
    for (let attempt = 0; ; attempt += 1) {
      const user = req.input + correction;
      const inputTokens = estimateTokens(system) + estimateTokens(user);
      if (inputTokens > this.env.AI_MAX_INPUT_TOKENS) {
        throw new AiError('INPUT_TOO_LARGE', `The prompt needs about ${inputTokens} tokens. The limit is ${this.env.AI_MAX_INPUT_TOKENS}.`);
      }
      const recordId = await this.budget.reserve({
        userId: req.userId, model: this.model, endpoint, requestType: req.type, executionId: req.executionId,
        worstCase: this.costs.cost(price, inputTokens, maxOutputTokens),
      });
      const started = Date.now();
      let settled = false;
      try {
        const reply = await this.provider.complete({
          model: this.model, endpoint, system, user, maxOutputTokens, timeoutMs: this.env.AI_TIMEOUT_SECONDS * 1000, signal: req.signal,
        });
        const tokensIn = reply.inputTokens ?? inputTokens;
        const tokensOut = reply.outputTokens ?? estimateTokens(reply.text);
        const measured = {
          inputTokens: tokensIn, outputTokens: tokensOut, latencyMs: Date.now() - started, estimatedCost: this.costs.cost(price, tokensIn, tokensOut),
        };
        let data: z.infer<T>;
        try {
          data = parseAiJson(reply.text, req.schema, reply.truncated);
        } catch (e) {
          const err = e as AiError;
          await this.usage.settle(recordId, { status: 'FAILED', ...measured, errorCode: err.code, errorMessage: err.message });
          settled = true;
          throw e;
        }
        await this.usage.settle(recordId, { status: 'SUCCESS', ...measured });
        settled = true;
        await this.saveToCache(key, req, data);
        await this.budget.warnIfNeeded(req.userId);
        return data;
      } catch (e) {
        const err = e instanceof AiError ? e : new AiError('PROVIDER_ERROR', 'The AI request failed.');
        if (!settled) {
          await this.usage.settle(recordId, {
            status: err.code === 'TIMEOUT' ? 'TIMEOUT' : 'FAILED', latencyMs: Date.now() - started, errorCode: err.code, errorMessage: err.message,
            // An unbilled failure frees the reservation. After a timeout or an abort it stays booked.
            ...(err.opts.charged ? {} : { estimatedCost: 0 }),
          });
        }
        this.logger.warn(`${req.type} attempt ${attempt + 1} failed: ${err.code}`);
        if (!err.opts.retryable || attempt >= this.env.AI_MAX_RETRIES || req.signal?.aborted) throw err;
        if (err.code === 'INVALID_RESPONSE') correction = `\n\nYour last reply was rejected: ${err.message} Reply again with only the JSON object.`;
        const base = this.env.NODE_ENV === 'test' ? 5 : 1000;
        await new Promise((r) => setTimeout(r, Math.min(err.opts.retryAfterMs ?? base * 2 ** attempt, 30_000)));
      }
    }
  }

  private async saveToCache<T extends z.ZodType>(key: string, req: AiRequest<T>, data: z.infer<T>): Promise<void> {
    const row = {
      userId: req.userId, requestType: req.type, model: this.model, response: data as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + CACHE_DAYS * 86_400_000),
    };
    await this.prisma.aIResponseCache.upsert({ where: { key }, create: { key, ...row }, update: row });
  }
}

function compactSchema(schema: z.ZodType): unknown {
  const { $schema: _omitted, ...rest } = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>;
  return rest;
}
