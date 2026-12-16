import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../common/env.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AIModelPricing } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type AiEndpoint, AiError, type AiModelInfo, AiProvider } from './ai-provider.interface.js';

type Price = Pick<AIModelPricing, 'inputPerMillion' | 'outputPerMillion'>;

/** Deliberately high: three bytes per token overestimates for English, JSON and Indian scripts alike. */
export const estimateTokens = (text: string): number => Math.ceil(Buffer.byteLength(text, 'utf8') / 3);

@Injectable()
export class AiCostService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly provider: AiProvider,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** In INR. The multiplier covers the gateway's currency buffer and platform fee. */
  cost(price: Price, inputTokens: number, outputTokens: number): Prisma.Decimal {
    return new Prisma.Decimal(price.inputPerMillion)
      .mul(inputTokens)
      .add(new Prisma.Decimal(price.outputPerMillion).mul(outputTokens))
      .div(1_000_000)
      .mul(this.env.AI_COST_MULTIPLIER)
      .toDecimalPlaces(6, Prisma.Decimal.ROUND_UP);
  }

  /** Without a price the budget cannot be enforced, so a model with no price is not used. */
  async priceFor(model: string): Promise<AIModelPricing> {
    const known = await this.prisma.aIModelPricing.findUnique({ where: { model } });
    if (known) return known;
    await this.verifyModel(model);
    const synced = await this.prisma.aIModelPricing.findUnique({ where: { model } });
    if (!synced) throw new AiError('PRICE_UNKNOWN', `No price is known for ${model}. Enter it on the AI activity page.`);
    return synced;
  }

  /** Looks the model up in the live catalogue and stores its price and endpoints. Costs nothing. */
  async verifyModel(model: string): Promise<{ info: AiModelInfo; endpoint: AiEndpoint }> {
    const info = (await this.provider.listModels()).find((m) => m.id === model);
    if (!info) throw new AiError('MODEL_UNAVAILABLE', `AICredits does not list a model called ${model}.`);
    if (!info.active) throw new AiError('MODEL_UNAVAILABLE', `${model} is listed but not active.`);
    const endpoint = this.endpointFor(info.endpoints);
    if (info.inputPerMillion !== null && info.outputPerMillion !== null) {
      const data = {
        inputPerMillion: info.inputPerMillion, outputPerMillion: info.outputPerMillion, contextLength: info.contextLength,
        endpoints: info.endpoints, source: 'AICredits catalogue', verifiedAt: new Date(),
      };
      await this.prisma.aIModelPricing.upsert({ where: { model }, create: { model, ...data }, update: data });
    }
    return { info, endpoint };
  }

  endpointFor(endpoints: string[]): AiEndpoint {
    if (this.env.AICREDITS_API_MODE !== 'auto') return this.env.AICREDITS_API_MODE;
    if (endpoints.some((e) => /chat[/_]completions/.test(e))) return 'chat';
    if (endpoints.some((e) => /responses/.test(e))) return 'responses';
    if (!endpoints.length) return 'chat';
    throw new AiError('MODEL_UNAVAILABLE', 'The model supports neither chat completions nor the Responses API.');
  }

  setPrice(model: string, inputPerMillion: number, outputPerMillion: number) {
    const data = { inputPerMillion, outputPerMillion, source: 'Entered by hand' };
    return this.prisma.aIModelPricing.upsert({ where: { model }, create: { model, ...data }, update: data });
  }
}
