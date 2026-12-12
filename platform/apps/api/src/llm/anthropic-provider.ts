import Anthropic from '@anthropic-ai/sdk';
import { ModelRefusalError, type ModelProvider, type ModelRequest, type ModelResult } from './model-provider';

/**
 * Claude via the Messages API. Credentials come from the SDK's own chain
 * (ANTHROPIC_API_KEY, or a profile from `ant auth login`); nothing is passed here.
 *
 * Server-side fallbacks ("default") are on: when a safety classifier declines on
 * the requested model, the API retries on a suitable fallback model in the same
 * call. The SDK retries 429/5xx twice by itself; there is no extra retry loop.
 */
export class AnthropicProvider implements ModelProvider {
  private client: Anthropic | undefined;

  constructor(client?: Anthropic) {
    this.client = client;
  }

  async complete(req: ModelRequest): Promise<ModelResult> {
    this.client ??= new Anthropic();
    const res = await this.client.beta.messages.create({
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      model: req.model,
      max_tokens: req.maxTokens,
      system: req.system,
      output_config: {
        effort: req.effort,
        ...(req.jsonSchema ? { format: { type: 'json_schema' as const, schema: req.jsonSchema } } : {}),
      },
      // Agent system prompts (rules + skills) repeat across runs; cache them.
      cache_control: { type: 'ephemeral' },
      messages: [{ role: 'user', content: req.prompt }],
    });
    const u = res.usage;
    const usage = {
      inputTokens: u.input_tokens,
      outputTokens: u.output_tokens,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      cacheReadTokens: u.cache_read_input_tokens ?? 0,
    };
    if (res.stop_reason === 'refusal') {
      const category = (res as { stop_details?: { category?: string } }).stop_details?.category;
      throw new ModelRefusalError(res.model, usage, category);
    }
    const text = res.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('');
    return { text, model: res.model, stopReason: res.stop_reason ?? 'unknown', usage };
  }
}
