import { Inject, Injectable } from '@nestjs/common';
import OpenAI, { APIConnectionTimeoutError, APIError, APIUserAbortError } from 'openai';
import { z } from 'zod';
import { ENV, type Env } from '../common/env.js';
import { type AiCompletion, type AiCompletionRequest, AiError, type AiModelInfo, AiProvider } from './ai-provider.interface.js';

/**
 * The fields used from GET /models, as published by AICredits. Everything except the
 * id is optional, because a catalogue change must not break requests.
 */
const modelSchema = z.object({
  id: z.string(),
  name: z.string().nullish(),
  is_active: z.boolean().nullish(),
  endpoints: z.array(z.string()).nullish(),
  supported_apis: z.array(z.string()).nullish(),
  input_cost_per_token_inr: z.coerce.number().nullish(),
  output_cost_per_token_inr: z.coerce.number().nullish(),
  context_length: z.coerce.number().nullish(),
});
const catalogueSchema = z.object({ data: z.array(z.unknown()) });

interface Quirks {
  tokenParameter: 'max_tokens' | 'max_completion_tokens';
  jsonMode: boolean;
}

@Injectable()
export class AiCreditsProvider extends AiProvider {
  readonly name = 'AICredits';
  readonly configured: boolean;
  private readonly client: OpenAI | null;
  /** What each model rejected, learned from 400 responses, which are not billed. */
  private readonly quirks = new Map<string, Quirks>();

  constructor(@Inject(ENV) private readonly env: Env) {
    super();
    this.configured = Boolean(env.AICREDITS_API_KEY);
    this.client = this.configured
      ? new OpenAI({ apiKey: env.AICREDITS_API_KEY, baseURL: env.AICREDITS_BASE_URL, maxRetries: 0 })
      : null;
  }

  async listModels(): Promise<AiModelInfo[]> {
    let body: unknown;
    try {
      const res = await fetch(`${this.env.AICREDITS_BASE_URL.replace(/\/$/, '')}/models`, {
        headers: this.configured ? { authorization: `Bearer ${this.env.AICREDITS_API_KEY}` } : {},
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new AiError('PROVIDER_ERROR', `The model list answered with HTTP ${res.status}.`);
      body = await res.json();
    } catch (e) {
      if (e instanceof AiError) throw e;
      throw new AiError('PROVIDER_ERROR', 'The model list could not be read.');
    }
    const list = catalogueSchema.safeParse(body);
    if (!list.success) throw new AiError('PROVIDER_ERROR', 'The model list has an unknown format.');
    const perMillion = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? null : n * 1_000_000);
    return list.data.data.flatMap((raw) => {
      const m = modelSchema.safeParse(raw);
      if (!m.success) return [];
      return [{
        id: m.data.id,
        name: m.data.name ?? m.data.id,
        active: m.data.is_active ?? true,
        endpoints: m.data.endpoints?.length ? m.data.endpoints : (m.data.supported_apis ?? []),
        inputPerMillion: perMillion(m.data.input_cost_per_token_inr),
        outputPerMillion: perMillion(m.data.output_cost_per_token_inr),
        contextLength: m.data.context_length ?? null,
      }];
    });
  }

  async complete(req: AiCompletionRequest): Promise<AiCompletion> {
    if (!this.client) throw new AiError('NOT_CONFIGURED', 'AICREDITS_API_KEY is not set.');
    const quirks = this.quirks.get(req.model) ?? { tokenParameter: 'max_tokens', jsonMode: true };
    // Each pass can drop one unsupported parameter, so three passes are enough.
    for (let pass = 0; ; pass += 1) {
      try {
        const result = req.endpoint === 'chat' ? await this.chat(this.client, req, quirks) : await this.responses(this.client, req, quirks);
        this.quirks.set(req.model, quirks);
        return result;
      } catch (e) {
        if (pass < 2 && e instanceof APIError && e.status === 400 && this.adapt(quirks, e.message)) continue;
        throw this.translate(e);
      }
    }
  }

  private async chat(client: OpenAI, req: AiCompletionRequest, quirks: Quirks): Promise<AiCompletion> {
    const res = await client.chat.completions.create(
      {
        model: req.model,
        messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }],
        [quirks.tokenParameter]: req.maxOutputTokens,
        ...(quirks.jsonMode ? { response_format: { type: 'json_object' as const } } : {}),
      },
      { timeout: req.timeoutMs, signal: req.signal },
    );
    const choice = res.choices?.[0];
    return {
      text: choice?.message?.content ?? '',
      inputTokens: res.usage?.prompt_tokens ?? null,
      outputTokens: res.usage?.completion_tokens ?? null,
      truncated: choice?.finish_reason === 'length',
    };
  }

  private async responses(client: OpenAI, req: AiCompletionRequest, quirks: Quirks): Promise<AiCompletion> {
    const res = await client.responses.create(
      {
        model: req.model,
        instructions: req.system,
        input: req.user,
        max_output_tokens: req.maxOutputTokens,
        store: false,
        ...(quirks.jsonMode ? { text: { format: { type: 'json_object' as const } } } : {}),
      },
      { timeout: req.timeoutMs, signal: req.signal },
    );
    return {
      text: res.output_text ?? '',
      inputTokens: res.usage?.input_tokens ?? null,
      outputTokens: res.usage?.output_tokens ?? null,
      truncated: res.status === 'incomplete',
    };
  }

  private adapt(quirks: Quirks, message: string): boolean {
    if (quirks.tokenParameter === 'max_tokens' && /max_completion_tokens/i.test(message)) {
      quirks.tokenParameter = 'max_completion_tokens';
      return true;
    }
    if (quirks.jsonMode && /response_format|json_object|text\.format|json mode/i.test(message)) {
      quirks.jsonMode = false;
      return true;
    }
    return false;
  }

  /** Provider messages can repeat parts of the prompt, so only the status and a fixed text are kept. */
  private translate(e: unknown): AiError {
    if (e instanceof APIUserAbortError) return new AiError('ABORTED', 'The request was cancelled.', { charged: true });
    if (e instanceof APIConnectionTimeoutError) return new AiError('TIMEOUT', 'The AI service did not answer in time.', { retryable: true, charged: true });
    if (e instanceof APIError) {
      const retryAfter = Number((e.headers as Headers | undefined)?.get('retry-after'));
      switch (e.status) {
        case 400: case 404: case 413: case 422:
          return new AiError('BAD_REQUEST', `The AI service rejected the request (HTTP ${e.status}). Check the model and endpoint.`);
        case 401: return new AiError('AUTHENTICATION', 'The AICredits API key was rejected.');
        case 402: return new AiError('INSUFFICIENT_FUNDS', 'The AICredits wallet or key budget is empty.');
        case 403: return new AiError('AUTHENTICATION', 'The AICredits account or key is not allowed to make this request.');
        case 429:
          return new AiError('RATE_LIMITED', 'The AI service is limiting requests.', {
            retryable: true, retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined,
          });
        default:
          return new AiError('PROVIDER_ERROR', `The AI service failed (HTTP ${e.status ?? 'none'}).`, { retryable: true });
      }
    }
    return new AiError('PROVIDER_ERROR', 'The AI service could not be reached.', { retryable: true });
  }
}
