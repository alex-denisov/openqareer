import type OpenAI from 'openai';
import { APIConnectionError, APIConnectionTimeoutError, APIError } from 'openai/error';
import { describe, expect, it } from 'vitest';
import type { CoachTurnInput } from '../domain/coach';
import { OpenRouterHostPins } from './openRouterHostPins';
import { OpenRouterCoachProvider } from './openRouterCoachProvider';
import { openRouterRouting } from './openRouterPrivacy';

const MINUTE = 60_000;
const validOutput = {
  message: 'Уточним масштаб запуска.',
  phase: 'evidence',
  memoryCandidates: [],
  nextQuestion: 'Сколько человек было в команде?',
  completeness: { known: ['Есть опыт запуска'], unknown: ['Масштаб'] },
  safety: { needsHuman: false, reason: null },
  careerTrack: null,
  actionProposals: [],
};

const input = (
  conversationId?: string,
  dataClass: CoachTurnInput['dataClass'] = 'personal',
): CoachTurnInput => ({
  candidateReference: 'candidate-test-001',
  dataClass,
  locale: 'ru-RU',
  phase: 'discovery',
  ...(conversationId ? { conversationId } : {}),
  messages: [{ id: 'm1', role: 'user', content: 'Секретная реплика кандидата' }],
});

const routing = (body: Record<string, unknown> | undefined) =>
  body?.provider as { order?: string[] } | undefined;

function harness(
  replies: Array<{ host?: string; error?: unknown; cached?: number; content?: string }>,
  logOverride?: (line: string) => void,
) {
  const bodies: Array<Record<string, unknown>> = [];
  const logs: string[] = [];
  let clock = 0;
  const pins = new OpenRouterHostPins({ now: () => clock });
  const client = {
    chat: {
      completions: {
        create: async (body: Record<string, unknown>) => {
          bodies.push(body);
          const reply = replies[bodies.length - 1] ?? {};
          if (reply.error) throw reply.error;
          return {
            id: `r${bodies.length}`,
            model: body.model,
            provider: reply.host,
            choices: [{ message: { content: reply.content ?? JSON.stringify(validOutput) } }],
            usage: {
              prompt_tokens: 1000,
              completion_tokens: 50,
              total_tokens: 1050,
              prompt_tokens_details: { cached_tokens: reply.cached ?? 0 },
            },
          };
        },
      },
    },
  } as unknown as OpenAI;
  const make = (model = 'deepseek/deepseek-v4.1-flash') =>
    new OpenRouterCoachProvider({
      apiKey: 'k',
      model,
      client,
      hostPins: pins,
      log: logOverride ?? ((line) => logs.push(line)),
    });
  return { bodies, logs, pins, make, advance: (ms: number) => (clock += ms) };
}

describe('закрепление хоста OpenRouter за беседой', () => {
  it('закрепляет хост, ответивший на ход, и передаёт его следующему первым', async () => {
    const h = harness([{ host: 'DeepInfra' }, { host: 'DeepInfra' }]);
    const provider = h.make();
    await provider.createTurn(input('conv-1'), 'k1');
    expect(routing(h.bodies[0])?.order).toBeUndefined();
    await provider.createTurn(input('conv-1'), 'k2');
    expect(routing(h.bodies[1])).toMatchObject({
      order: ['DeepInfra'],
      allow_fallbacks: true,
      data_collection: 'deny',
    });
  });

  it('другая беседа и другая модель не получают чужого закрепления', async () => {
    const h = harness([{ host: 'DeepInfra' }, {}, {}]);
    await h.make().createTurn(input('conv-1'), 'k1');
    await h.make().createTurn(input('conv-2'), 'k2');
    await h.make('z-ai/glm-5.3-flash').createTurn(input('conv-1'), 'k3');
    expect(routing(h.bodies[1])?.order).toBeUndefined();
    expect(routing(h.bodies[2])?.order).toBeUndefined();
  });

  it('хост, ответивший вместо закреплённого, становится новым закреплением', async () => {
    const h = harness([{ host: 'DeepInfra' }, { host: 'Novita' }, {}]);
    const provider = h.make();
    for (const key of ['k1', 'k2', 'k3']) await provider.createTurn(input('conv-1'), key);
    expect(routing(h.bodies[1])?.order).toEqual(['DeepInfra']);
    expect(routing(h.bodies[2])?.order).toEqual(['Novita']);
  });

  it('отказ хода (429) снимает закрепление: следующий ход идёт по пулу', async () => {
    const rateLimited = new APIError(429, undefined, 'rate', undefined);
    const h = harness([{ host: 'DeepInfra' }, { error: rateLimited }, { host: 'Novita' }, {}]);
    const provider = h.make();
    await provider.createTurn(input('conv-1'), 'k1');
    await expect(provider.createTurn(input('conv-1'), 'k2')).rejects.toMatchObject({
      code: 'provider_rate_limited',
    });
    await provider.createTurn(input('conv-1'), 'k3');
    expect(routing(h.bodies[2])?.order).toBeUndefined();
    await provider.createTurn(input('conv-1'), 'k4');
    expect(routing(h.bodies[3])?.order).toEqual(['Novita']);
  });

  it('закрепление живёт 30 минут без активности; ход продлевает срок', async () => {
    const h = harness([{ host: 'DeepInfra' }, { host: 'DeepInfra' }, {}, {}]);
    const provider = h.make();
    await provider.createTurn(input('conv-1'), 'k1');
    h.advance(29 * MINUTE);
    await provider.createTurn(input('conv-1'), 'k2');
    expect(routing(h.bodies[1])?.order).toEqual(['DeepInfra']);
    h.advance(29 * MINUTE);
    await provider.createTurn(input('conv-1'), 'k3');
    expect(routing(h.bodies[2])?.order).toEqual(['DeepInfra']);
    h.advance(31 * MINUTE);
    await provider.createTurn(input('conv-1'), 'k4');
    expect(routing(h.bodies[3])?.order).toBeUndefined();
  });

  it('без идентификатора беседы ключом служит кандидат; Free и платный закрепляют одинаково', async () => {
    const h = harness([{ host: 'DeepInfra' }, {}]);
    const provider = h.make('z-ai/glm-5.3-flash');
    await provider.createTurn({ ...input(), modelTier: 'free' }, 'k1');
    await provider.createTurn(input(), 'k2');
    expect(routing(h.bodies[1])?.order).toEqual(['DeepInfra']);
  });

  it('не пишет в хранилище и в журнал содержимого: только хост, время и числа', async () => {
    const h = harness([{ host: 'DeepInfra', cached: 600 }]);
    await h.make().createTurn(input('conv-1'), 'k1');
    expect(h.pins.snapshot()).toEqual([{ host: 'DeepInfra', at: 0 }]);
    const logged = h.logs.join('\n');
    expect(logged).not.toContain('Секретная');
    expect(logged).not.toContain('Уточним');
    expect(JSON.parse(h.logs[0] as string)).toMatchObject({
      msg: 'coach-host-pin',
      host: 'DeepInfra',
      pinned: false,
      inputTokens: 1000,
      cachedTokens: 600,
      cachedShare: 0.6,
    });
  });

  it.each([
    ['5xx', () => new APIError(503, undefined, 'down', undefined), true],
    ['сеть', () => new APIConnectionError({ message: 'net' }), true],
    ['таймаут ответа', () => new APIConnectionTimeoutError(), false],
    ['402 бюджет', () => new APIError(402, undefined, 'credits', undefined), false],
  ])('отказ «%s»: закрепление %s', async (_name, makeError, cleared) => {
    const h = harness([{ host: 'DeepInfra' }, { error: makeError() }, {}]);
    const provider = h.make();
    await provider.createTurn(input('conv-1'), 'k1');
    await expect(provider.createTurn(input('conv-1'), 'k2')).rejects.toBeDefined();
    await provider.createTurn(input('conv-1'), 'k3');
    expect(routing(h.bodies[2])?.order).toEqual(cleared ? undefined : ['DeepInfra']);
  });

  it('невалидный ответ модели закрепление не снимает', async () => {
    const h = harness([{ host: 'DeepInfra' }, { content: 'не json' }, {}]);
    const provider = h.make();
    await provider.createTurn(input('conv-1'), 'k1');
    await expect(provider.createTurn(input('conv-1'), 'k2')).rejects.toMatchObject({
      code: 'provider_output_invalid',
    });
    await provider.createTurn(input('conv-1'), 'k3');
    expect(routing(h.bodies[2])?.order).toEqual(['DeepInfra']);
  });

  it('сбой журнала не превращает успешный ход в ошибку, закрепление остаётся', async () => {
    const h = harness([{ host: 'DeepInfra' }, {}], () => {
      throw new Error('disk full');
    });
    const provider = h.make();
    await expect(provider.createTurn(input('conv-1'), 'k1')).resolves.toMatchObject({
      provider: 'openrouter',
    });
    await provider.createTurn(input('conv-1'), 'k2');
    expect(routing(h.bodies[1])?.order).toEqual(['DeepInfra']);
  });

  it('стрим: хост берётся из чанков и закрепляется', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const json = JSON.stringify(validOutput);
    const stream = (host: string) => ({
      async *[Symbol.asyncIterator]() {
        yield { id: 'g', model: 'm', provider: host, choices: [{ delta: { content: json } }] };
        yield {
          id: 'g',
          model: 'm',
          provider: host,
          choices: [],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        };
      },
    });
    const client = {
      chat: {
        completions: {
          create: async (body: Record<string, unknown>) => (bodies.push(body), stream('Novita')),
        },
      },
    } as unknown as OpenAI;
    const provider = new OpenRouterCoachProvider({
      apiKey: 'k',
      model: 'deepseek/deepseek-v4.1-flash',
      client,
      hostPins: new OpenRouterHostPins(),
      log: () => undefined,
    });
    const options = { onMessageText: () => undefined };
    await provider.createTurn(input('conv-1'), 'k1', options);
    await provider.createTurn(input('conv-1'), 'k2', options);
    expect(routing(bodies[1])?.order).toEqual(['Novita']);
  });

  it('ограничивает число закреплений, вытесняя самые старые', () => {
    let clock = 0;
    const pins = new OpenRouterHostPins({ now: () => clock, maxEntries: 2 });
    pins.set('a', 'H1');
    clock += 1;
    pins.set('b', 'H2');
    clock += 1;
    pins.set('c', 'H3');
    expect(pins.get('a')).toBeUndefined();
    expect(pins.get('c')).toBe('H3');
  });

  it('предпочтительный хост не снимает ограничений пула', () => {
    const routing = openRouterRouting({
      personal: true,
      model: 'deepseek/deepseek-v4.1-flash',
      pool: 'latency',
      preferredHost: 'DeepInfra',
    });
    expect(routing.provider).toMatchObject({
      order: ['DeepInfra'],
      allow_fallbacks: true,
      data_collection: 'deny',
      quantizations: ['fp8'],
      max_price: { prompt: 0.15, completion: 0.6 },
    });
  });
});
