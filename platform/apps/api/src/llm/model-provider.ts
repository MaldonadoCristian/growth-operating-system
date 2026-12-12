import type { TokenUsage } from './pricing';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface ModelRequest {
  model: string;
  effort: Effort;
  system: string;
  prompt: string;
  maxTokens: number;
  /** Structured output: the reply is JSON matching this schema. */
  jsonSchema?: Record<string, unknown> | undefined;
  /** Server-side web search with at most this many searches (billed per search). */
  webSearchMaxUses?: number | undefined;
}

export interface ModelResult {
  text: string;
  /** The model that actually answered (may differ after a server-side fallback). */
  model: string;
  stopReason: string;
  usage: TokenUsage;
}

/** The model declined. Usage is still billed, so it is carried for settlement. */
export class ModelRefusalError extends Error {
  constructor(
    readonly model: string,
    readonly usage: TokenUsage,
    readonly category?: string,
  ) {
    super(`Model refused the request${category ? ` (${category})` : ''}`);
    this.name = 'ModelRefusalError';
  }
}

export interface ModelProvider {
  complete(request: ModelRequest): Promise<ModelResult>;
}

export const MODEL_PROVIDER = Symbol('MODEL_PROVIDER');
