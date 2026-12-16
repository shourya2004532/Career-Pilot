export type AiEndpoint = 'chat' | 'responses';

export interface AiModelInfo {
  id: string;
  name: string;
  active: boolean;
  endpoints: string[];
  /** INR per million tokens. Null when the catalogue does not give a price. */
  inputPerMillion: number | null;
  outputPerMillion: number | null;
  contextLength: number | null;
}

export interface AiCompletionRequest {
  model: string;
  endpoint: AiEndpoint;
  system: string;
  user: string;
  maxOutputTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface AiCompletion {
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
  truncated: boolean;
}

export abstract class AiProvider {
  abstract readonly name: string;
  abstract readonly configured: boolean;
  abstract listModels(): Promise<AiModelInfo[]>;
  /** One request, no retries. Retrying is decided in AiService, where each attempt is budgeted. */
  abstract complete(request: AiCompletionRequest): Promise<AiCompletion>;
}

export type AiErrorCode =
  | 'NOT_CONFIGURED' | 'PRICE_UNKNOWN' | 'MODEL_UNAVAILABLE' | 'BUDGET_EXCEEDED' | 'INPUT_TOO_LARGE' | 'AUTHENTICATION' | 'INSUFFICIENT_FUNDS'
  | 'RATE_LIMITED' | 'TIMEOUT' | 'PROVIDER_ERROR' | 'BAD_REQUEST' | 'EMPTY_RESPONSE' | 'INVALID_RESPONSE' | 'ABORTED';

/** `charged` says whether the provider may have billed for the failed request. */
export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    readonly opts: { retryable?: boolean; charged?: boolean; retryAfterMs?: number } = {},
  ) {
    super(message);
    this.name = 'AiError';
  }
}
