import type OpenAI from 'openai';
import { describe, expect, it } from 'vitest';
import { COACH_TURN_JSON_SCHEMA, type CoachTurnInput } from '../domain/coach';
import { estimateCoachTurnTokens } from '../domain/coachInputBudget';
import { serializeCoachInput } from '../domain/coachInputSerialization';
import { coachSchemaOnceEnabled } from './coachSchemaOnce';
import { NativeCoachProvider } from './nativeCoachProvider';
import { OpenAICompatibleCoachProvider } from './openAICompatibleCoachProvider';
import { OpenAICoachProvider } from './openAICoachProvider';
import { OpenRouterCoachProvider } from './openRouterCoachProvider';

const input: CoachTurnInput = {
  candidateReference: 'candidate-test-001',
  dataClass: 'synthetic',
  locale: 'ru-RU',
  phase: 'discovery',
  messages: [{ id: 'message-1', role: 'user', content: 'Проверим опыт.' }],
};
const reply = {
  message: 'Сначала уточним результат.',
  phase: 'evidence',
  memoryCandidates: [],
  nextQuestion: 'Что изменилось?',
  completeness: { known: ['Есть опыт'], unknown: ['Результат'] },
  safety: { needsHuman: false, reason: null },
};
const sentUser = (messages: unknown): string =>
  JSON.stringify(
    (messages as Array<{ role: string; content: string }>).find((m) => m.role === 'user'),
  );

describe('serializeCoachInput without the output contract (B-H1)', () => {
  it('drops outputContract and saves about 1.8K tokens (bytes/4 estimate)', () => {
    const withContract = serializeCoachInput(input);
    const without = serializeCoachInput(input, { outputContract: false });

    expect(JSON.parse(withContract)).toHaveProperty('outputContract');
    expect(JSON.parse(without)).not.toHaveProperty('outputContract');
    const saved =
      Math.ceil(Buffer.byteLength(withContract) / 4) - Math.ceil(Buffer.byteLength(without) / 4);
    expect(saved).toBeGreaterThanOrEqual(1_700);
    // The rest of the input is byte-for-byte the same: the cached prefix logic is untouched.
    const { outputContract: _contract, ...rest } = JSON.parse(withContract) as Record<
      string,
      unknown
    >;
    expect(JSON.parse(without)).toEqual(rest);
    expect(estimateCoachTurnTokens(input)).toBeGreaterThan(0);
  });
});

describe('coachSchemaOnceEnabled (B-H1)', () => {
  it('is off by default and with the flag off', () => {
    expect(coachSchemaOnceEnabled('openrouter', {})).toBe(false);
    expect(coachSchemaOnceEnabled('openrouter', { OPENQAREER_COACH_SCHEMA_ONCE: ' ' })).toBe(false);
    expect(coachSchemaOnceEnabled('openrouter', { OPENQAREER_COACH_SCHEMA_ONCE: 'off' })).toBe(
      false,
    );
  });

  it('is on for every schema provider with `on`, `1` or `true`', () => {
    for (const value of ['on', '1', 'true', ' TRUE ']) {
      expect(coachSchemaOnceEnabled('openrouter', { OPENQAREER_COACH_SCHEMA_ONCE: value })).toBe(
        true,
      );
    }
    for (const value of ['0', 'false']) {
      expect(coachSchemaOnceEnabled('openrouter', { OPENQAREER_COACH_SCHEMA_ONCE: value })).toBe(
        false,
      );
    }
  });

  it('takes a provider list: only the named providers drop the duplicate', () => {
    const env = { OPENQAREER_COACH_SCHEMA_ONCE: 'openai, gemini' };
    expect(coachSchemaOnceEnabled('openai', env)).toBe(true);
    expect(coachSchemaOnceEnabled('gemini', env)).toBe(true);
    expect(coachSchemaOnceEnabled('openrouter', env)).toBe(false);
  });
});

function chatClient(calls: Array<Record<string, unknown>>): OpenAI {
  return {
    chat: {
      completions: {
        create: async (body: Record<string, unknown>) => {
          calls.push(body);
          return {
            id: 'r1',
            model: 'm',
            choices: [{ message: { content: JSON.stringify(reply) } }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          };
        },
      },
    },
  } as unknown as OpenAI;
}

describe('providers send the schema once when asked (B-H1)', () => {
  it('OpenRouter: response_format carries it, the input does not', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const provider = new OpenRouterCoachProvider({
      apiKey: 'k',
      model: 'deepseek/deepseek-v4.1-flash-1017',
      structuredOutput: true,
      schemaOnce: true,
      client: chatClient(calls),
    });
    const output = await provider.createTurn(input, 'key-1');

    expect(sentUser(calls[0]!.messages)).not.toContain('outputContract');
    expect(
      (calls[0]!.response_format as { json_schema: { schema: unknown } }).json_schema.schema,
    ).toEqual(COACH_TURN_JSON_SCHEMA);
    expect(output.result.message).toBe(reply.message);
  });

  it('OpenRouter without a schema in the request keeps the contract in the input', async () => {
    const calls: Array<Record<string, unknown>> = [];
    await new OpenRouterCoachProvider({
      apiKey: 'k',
      model: 'deepseek/deepseek-v4.1-flash-1017',
      structuredOutput: false,
      schemaOnce: true,
      client: chatClient(calls),
    }).createTurn(input, 'key-2');

    expect(sentUser(calls[0]!.messages)).toContain('outputContract');
    expect(calls[0]!.response_format).toBeUndefined();
  });

  it('OpenRouter default (no flag) is unchanged: the contract stays in the input', async () => {
    const calls: Array<Record<string, unknown>> = [];
    await new OpenRouterCoachProvider({
      apiKey: 'k',
      structuredOutput: true,
      client: chatClient(calls),
    }).createTurn(input, 'key-3');

    expect(sentUser(calls[0]!.messages)).toContain('outputContract');
  });

  it('OpenAI-compatible: schema once only with structured output', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const make = (structuredOutput: boolean) =>
      new OpenAICompatibleCoachProvider({
        provider: 'fireworks',
        apiKey: 'k',
        baseUrl: 'https://x.invalid',
        model: 'm',
        structuredOutput,
        schemaOnce: true,
        client: chatClient(calls),
      });
    await make(true).createTurn(input, 'key-4');
    await make(false).createTurn(input, 'key-5');

    expect(sentUser(calls[0]!.messages)).not.toContain('outputContract');
    expect(sentUser(calls[1]!.messages)).toContain('outputContract');
  });

  it('OpenAI: the Responses input has no outputContract, text.format has the schema', async () => {
    const requests: Array<Record<string, unknown>> = [];
    const client = {
      responses: {
        create: async (body: Record<string, unknown>) => {
          requests.push(body);
          return {
            id: 'r1',
            model: 'gpt',
            status: 'completed',
            output_text: JSON.stringify(reply),
            usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
          };
        },
      },
    } as unknown as OpenAI;
    await new OpenAICoachProvider({
      apiKey: 'k',
      model: 'gpt-5.6-luna',
      schemaOnce: true,
      client,
    }).createTurn(input, 'key-6');

    expect(String(requests[0]!.input)).not.toContain('outputContract');
    expect(JSON.stringify(requests[0]!.text)).toContain('career_coach_turn');
  });

  it('Gemini sends it once; Anthropic-style natives keep it in the text', async () => {
    const bodies: Array<{
      contents?: Array<{ parts: Array<{ text: string }> }>;
      messages?: Array<{ content: string }>;
    }> = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({
          responseId: 'g1',
          modelVersion: 'gemini',
          candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }],
          usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
          content: [{ type: 'text', text: JSON.stringify(reply) }],
          usage: { input_tokens: 1, output_tokens: 1 },
          id: 'a1',
          model: 'claude',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };
    const make = (provider: 'gemini' | 'anthropic') =>
      new NativeCoachProvider({
        provider,
        apiKey: 'k',
        baseUrl: 'https://x.invalid/v1',
        model: 'm',
        schemaOnce: true,
        fetchImpl,
      });
    await make('gemini').createTurn(input, 'key-7');
    await make('anthropic').createTurn(input, 'key-8');

    expect(bodies[0]!.contents![0]!.parts[0]!.text).not.toContain('outputContract');
    expect(bodies[1]!.messages![0]!.content).toContain('outputContract');
  });
});
