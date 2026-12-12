import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { AnthropicProvider } from '../src/llm/anthropic-provider';
import { ModelRefusalError } from '../src/llm/model-provider';

function fakeClient(response: Record<string, unknown>) {
  const calls: Record<string, unknown>[] = [];
  const client = { beta: { messages: { create: async (body: Record<string, unknown>) => { calls.push(body); return response; } } } };
  return { client: client as unknown as Anthropic, calls };
}

const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 7000 };
const req = { model: 'claude-opus-5-5', effort: 'medium' as const, system: 'rules', prompt: 'brief', maxTokens: 16000 };

describe('AnthropicProvider', () => {
  it('sends server-side fallbacks, effort and caching, and returns text with usage', async () => {
    const { client, calls } = fakeClient({
      model: 'claude-opus-5-5', stop_reason: 'end_turn', usage,
      content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Hola' }],
    });
    const out = await new AnthropicProvider(client).complete(req);
    expect(calls[0]).toMatchObject({
      betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', model: 'claude-opus-5-5',
      output_config: { effort: 'medium' }, cache_control: { type: 'ephemeral' }, system: 'rules',
    });
    expect(calls[0]).not.toHaveProperty('thinking');
    expect(out).toEqual({
      text: 'Hola', model: 'claude-opus-5-5', stopReason: 'end_turn',
      usage: { inputTokens: 10, outputTokens: 5, cacheWriteTokens: 0, cacheReadTokens: 7000 },
    });
  });

  it('asks for structured output when a schema is given', async () => {
    const { client, calls } = fakeClient({ model: 'claude-opus-5-5', stop_reason: 'end_turn', usage, content: [{ type: 'text', text: '{}' }] });
    await new AnthropicProvider(client).complete({ ...req, jsonSchema: { type: 'object' } });
    expect(calls[0]).toMatchObject({ output_config: { effort: 'medium', format: { type: 'json_schema', schema: { type: 'object' } } } });
  });

  it('turns a refusal into ModelRefusalError before reading content', async () => {
    const { client } = fakeClient({ model: 'claude-opus-5-5', stop_reason: 'refusal', stop_details: { category: 'cyber' }, usage, content: [] });
    await expect(new AnthropicProvider(client).complete(req)).rejects.toBeInstanceOf(ModelRefusalError);
  });
});
