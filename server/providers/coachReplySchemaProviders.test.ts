import type OpenAI from 'openai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COACH_TURN_JSON_SCHEMA, type CoachTurnInput } from '../domain/coach';
import { COACH_REPLY_JSON_SCHEMA } from '../domain/coachReplySchema';
import type { CoachProvider, CoachProviderResult, CoachTurnOptions } from './coachProvider';
import { NativeCoachProvider } from './nativeCoachProvider';
import { OpenAICompatibleCoachProvider } from './openAICompatibleCoachProvider';
import { OpenAICoachProvider } from './openAICoachProvider';
import { OpenRouterCoachProvider } from './openRouterCoachProvider';
import { ResilientCoachProvider } from './resilientCoachProvider';

const input: CoachTurnInput = {
  candidateReference: 'candidate-test-001',
  dataClass: 'synthetic',
  locale: 'ru-RU',
  phase: 'market',
  messages: [{ id: 'message-1', role: 'user', content: 'Проверим опыт.' }],
};
// What the model returns for the short schema: no strategist fields at all.
const replyOnly = {
  message: 'Сначала уточним результат.',
  phase: 'evidence',
  memoryCandidates: [],
  nextQuestion: 'Что изменилось?',
  completeness: { known: ['Есть опыт'], unknown: ['Результат'] },
  safety: { needsHuman: false, reason: null },
  adaptationTask: null,
  quickReplies: [],
  nextSection: null,
};
const userOf = (messages: unknown) =>
  JSON.stringify(
    (messages as Array<{ role: string; content: string }>).find((m) => m.role === 'user'),
  );

function chatClient(calls: Array<Record<string, unknown>>): OpenAI {
  return {
    chat: {
      completions: {
        create: async (body: Record<string, unknown>) => {
          calls.push(body);
          return {
            id: 'r1',
            model: 'm',
            choices: [{ message: { content: JSON.stringify(replyOnly) } }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          };
        },
      },
    },
  } as unknown as OpenAI;
}
const sentSchema = (call: Record<string, unknown> | undefined) =>
  (call?.response_format as { json_schema: { name: string; schema: unknown } }).json_schema;

describe('the consultant reply asks the model for the short schema (B-H2)', () => {
  beforeEach(() => vi.stubEnv('OPENQAREER_COACH_REPLY_SCHEMA', 'on'));
  afterEach(() => vi.unstubAllEnvs());

  it('OpenRouter: split reply → short schema; the answer parses with strategist fields defaulted', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const provider = new OpenRouterCoachProvider({
      apiKey: 'k',
      model: 'deepseek/deepseek-v4.1-flash-1017',
      structuredOutput: true,
      client: chatClient(calls),
    });

    const reply = await provider.createTurn({ ...input, activeRole: 'career_consultant' }, 'k1', {
      split: 'reply',
    });
    await provider.createTurn({ ...input, activeRole: 'career_consultant' }, 'k2');
    await provider.createTurn({ ...input, activeRole: 'career_strategist' }, 'k3', {
      split: 'reply',
    });

    expect(sentSchema(calls[0]).name).toBe('career_coach_reply');
    expect(sentSchema(calls[0]).schema).toBe(COACH_REPLY_JSON_SCHEMA);
    expect(sentSchema(calls[1]).schema).toBe(COACH_TURN_JSON_SCHEMA);
    expect(sentSchema(calls[2]).schema).toBe(COACH_TURN_JSON_SCHEMA);
    expect(reply.result.careerTrack).toBeNull();
    expect(reply.result.actionProposals).toEqual([]);
    // Without schemaOnce the text copy in the input is the same short schema, never the full one.
    expect(userOf(calls[0]!.messages)).not.toContain('actionProposals');
    expect(userOf(calls[1]!.messages)).toContain('actionProposals');
  });

  it('OpenAI-compatible and OpenAI send the short schema too', async () => {
    const calls: Array<Record<string, unknown>> = [];
    await new OpenAICompatibleCoachProvider({
      provider: 'fireworks',
      apiKey: 'k',
      baseUrl: 'https://x.invalid',
      model: 'm',
      structuredOutput: true,
      client: chatClient(calls),
    }).createTurn(input, 'k4', { split: 'reply' });
    const requests: Array<Record<string, unknown>> = [];
    const responses = {
      responses: {
        create: async (body: Record<string, unknown>) => {
          requests.push(body);
          return {
            id: 'r1',
            model: 'gpt',
            status: 'completed',
            output_text: JSON.stringify(replyOnly),
            usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
          };
        },
      },
    } as unknown as OpenAI;
    await new OpenAICoachProvider({
      apiKey: 'k',
      model: 'gpt-5.6-luna',
      client: responses,
    }).createTurn(input, 'k5', { split: 'reply' });

    expect(sentSchema(calls[0]).name).toBe('career_coach_reply');
    expect(JSON.stringify(requests[0]!.text)).toContain('career_coach_reply');
    expect(JSON.stringify(requests[0]!.text)).not.toContain('actionProposals');
  });

  it('Gemini sends the short schema as responseJsonSchema', async () => {
    const bodies: Array<{ generationConfig: { responseJsonSchema: { properties: object } } }> = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({
          responseId: 'g1',
          modelVersion: 'gemini',
          candidates: [{ content: { parts: [{ text: JSON.stringify(replyOnly) }] } }],
          usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };
    const provider = new NativeCoachProvider({
      provider: 'gemini',
      apiKey: 'k',
      baseUrl: 'https://x.invalid/v1beta',
      model: 'gemini-3.5-flash',
      fetchImpl,
    });
    await provider.createTurn(input, 'k6', { split: 'reply' });
    await provider.createTurn(input, 'k7');

    expect(Object.keys(bodies[0]!.generationConfig.responseJsonSchema.properties)).not.toContain(
      'actionProposals',
    );
    expect(Object.keys(bodies[1]!.generationConfig.responseJsonSchema.properties)).toContain(
      'actionProposals',
    );
  });
});

describe('the provider queue tells every stage whether it writes the reply (B-H2)', () => {
  it('forwards split, with or without a stream listener', async () => {
    const seen: Array<CoachTurnOptions | undefined> = [];
    const stage: CoachProvider = {
      async createTurn(_input, _key, options) {
        seen.push(options);
        return {
          provider: 'openrouter',
          model: 'm',
          responseId: 'r',
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
          result: {},
        } as unknown as CoachProviderResult;
      },
    };
    const queue = new ResilientCoachProvider({ routes: [{ id: 'openrouter', provider: stage }] });

    await queue.createTurn(input, '11111111-1111-4111-8111-111111111111', { split: 'reply' });
    await queue.createTurn(input, '22222222-2222-4222-8222-222222222222', {
      split: 'reply',
      onMessageText: () => undefined,
    });
    await queue.createTurn(input, '33333333-3333-4333-8333-333333333333');

    expect(seen[0]).toEqual({ split: 'reply' });
    expect(seen[1]?.split).toBe('reply');
    expect(typeof seen[1]?.onMessageText).toBe('function');
    expect(seen[2]).toBeUndefined();
  });
});

describe('the short schema stays off without its switch (B-H2)', () => {
  it('OpenRouter sends the full schema for the split reply', async () => {
    vi.stubEnv('OPENQAREER_COACH_REPLY_SCHEMA', '');
    const calls: Array<Record<string, unknown>> = [];
    const provider = new OpenRouterCoachProvider({
      apiKey: 'k',
      model: 'deepseek/deepseek-v4.1-flash-1017',
      structuredOutput: true,
      client: chatClient(calls),
    });
    const reply = await provider.createTurn(input, 'k9', { split: 'reply' });

    expect(sentSchema(calls[0]).schema).toBe(COACH_TURN_JSON_SCHEMA);
    expect(reply.requestShape).toEqual({ contractInInput: true, schemaName: 'career_coach_turn' });
    vi.unstubAllEnvs();
  });
});
