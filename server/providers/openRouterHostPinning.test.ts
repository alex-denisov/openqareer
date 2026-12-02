import type OpenAI from 'openai';
import { APIError } from 'openai/error';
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

function harness(replies: Array<{ host?: string; error?: unknown; cached?: number }>) {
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
            choices: [{ message: { content: JSON.stringify(validOutput) } }],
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
      log: (line) => logs.push(line),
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
