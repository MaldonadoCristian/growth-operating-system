import Anthropic from '@anthropic-ai/sdk';
import type { TokenUsage } from './pricing';
import { ModelRefusalError, type ModelProvider, type ModelRequest, type ModelResult } from './model-provider';

/** A server tool loop can pause mid-turn; we resume it a bounded number of times. */
const MAX_CONTINUATIONS = 4;

type BetaMessage = Anthropic.Beta.Messages.BetaMessage;
type BetaParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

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
    const messages: BetaParams['messages'] = [{ role: 'user', content: req.prompt }];
    const usage: Required<TokenUsage> = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, webSearches: 0 };
    const texts: string[] = [];
    const sources = new Map<string, string>();
    let res: BetaMessage;
    let turns = 0;
    do {
      res = await this.client.beta.messages.create({
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        model: req.model,
        max_tokens: req.maxTokens,
        system: req.system,
        output_config: {
          effort: req.effort,
          ...(req.jsonSchema ? { format: { type: 'json_schema' as const, schema: req.jsonSchema } } : {}),
        },
        ...(req.webSearchMaxUses
          ? { tools: [{ type: 'web_search_20260318' as const, name: 'web_search' as const, max_uses: req.webSearchMaxUses }] }
          : {}),
        // Agent system prompts (rules + skills) repeat across runs; cache them.
        cache_control: { type: 'ephemeral' },
        messages,
      } as BetaParams);
      const u = res.usage;
      usage.inputTokens += u.input_tokens;
      usage.outputTokens += u.output_tokens;
      usage.cacheWriteTokens += u.cache_creation_input_tokens ?? 0;
      usage.cacheReadTokens += u.cache_read_input_tokens ?? 0;
      usage.webSearches += u.server_tool_use?.web_search_requests ?? 0;
      if (res.stop_reason === 'refusal') {
        const category = (res as { stop_details?: { category?: string } }).stop_details?.category;
        throw new ModelRefusalError(res.model, usage, category);
      }
      for (const block of res.content) {
        if (block.type !== 'text') continue;
        texts.push(block.text);
        for (const c of (block as { citations?: Array<{ url?: string; title?: string | null }> | null }).citations ?? []) {
          if (c.url && !sources.has(c.url)) sources.set(c.url, c.title ?? c.url);
        }
      }
      if (res.stop_reason !== 'pause_turn') break;
      // Resume a paused server-tool turn by sending the assistant content back as is.
      messages.push({ role: 'assistant', content: res.content } as unknown as Anthropic.Beta.Messages.BetaMessageParam);
    } while (++turns < MAX_CONTINUATIONS);

    let text = texts.join('');
    if (sources.size > 0 && !req.jsonSchema) {
      text += `\n\nFuentes consultadas (búsqueda web):\n${[...sources].map(([url, title]) => `- ${title}: ${url}`).join('\n')}`;
    }
    return { text, model: res.model, stopReason: res.stop_reason ?? 'unknown', usage };
  }
}
