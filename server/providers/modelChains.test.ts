import { describe, expect, it } from 'vitest';
import { CoachProviderError } from './coachProvider';
import { buildCoachChainProvider, chainRoutes, chainStageLabel, MODEL_CHAINS } from './modelChains';
import { isMutableModelAlias } from './modelRegistry';

const labels = (mechanic: keyof typeof MODEL_CHAINS) => MODEL_CHAINS[mechanic].map(chainStageLabel);

const V41 = 'openrouter:deepseek/deepseek-v4.1-flash';
const M1017 = 'openrouter:deepseek/deepseek-v4.1-flash-1017';
const GLM = 'openrouter:z-ai/glm-5.3-flash';

describe('цепочки моделей по механикам (28.10, три ступени с 01.12)', () => {
  it('консультант платных тарифов: 1017 → deepseek-v4.1-flash → glm (B580)', () => {
    expect(labels('coach')).toEqual([M1017, V41, GLM]);
  });

  it('консультант Free: glm первой, затем две запасные DeepSeek (B579)', () => {
    expect(labels('coachFree')).toEqual([GLM, V41, M1017]);
  });

  it('фоновая обработка только через OpenRouter (решение владельца 04.11)', () => {
    expect(labels('bulk').every((label) => label.startsWith('openrouter:'))).toBe(true);
  });

  it('разбор резюме: glm первой, затем deepseek-v4.1-flash и 1017', () => {
    expect(labels('resumeParsing')).toEqual([GLM, V41, M1017]);
  });

  it('черновики LinkedIn и названия ролей: три разные модели, без Luna и Vertex', () => {
    expect(labels('linkedinDrafts')).toEqual([M1017, V41, GLM]);
    expect(labels('roleNames')).toEqual([V41, M1017, GLM]);
  });

  it('письмо: по одному вызову — DeepSeek, GLM, 1017 (B640), Vertex не ступень', () => {
    expect(labels('coverLetters')).toEqual([V41, GLM, M1017]);
  });

  it('сообщение знакомому и рекрутёру: GLM, затем две DeepSeek (B753)', () => {
    expect(labels('contactMessages')).toEqual([GLM, V41, M1017]);
  });

  it('роли кампании: deepseek-v4-flash дважды, затем glm', () => {
    expect(labels('campaignRoles')).toEqual([
      'openrouter:deepseek/deepseek-v4-flash',
      'openrouter:deepseek/deepseek-v4-flash',
      GLM,
    ]);
  });

  it('фон, пункты резюме и KPI: три ступени', () => {
    expect(labels('bulk')).toEqual(['openrouter:deepseek/deepseek-v4-flash', M1017, GLM]);
    expect(labels('experienceBullets')).toEqual([GLM, M1017, V41]);
    expect(labels('kpiImport')).toEqual([GLM, V41, M1017]);
  });

  it('Vertex и Luna выключены решением владельца: ни одна цепочка их не содержит', () => {
    for (const mechanic of Object.keys(MODEL_CHAINS) as Array<keyof typeof MODEL_CHAINS>) {
      const chain = labels(mechanic);
      expect(chain, mechanic).not.toContain('vertex');
      expect(chain.some((label) => label.includes('luna')), mechanic).toBe(false);
    }
  });

  it('квиз по навыку профиля идёт по цепочке консультанта (блок A, пакет 3)', () => {
    expect(labels('skillQuizzes')).toEqual(labels('coach'));
  });

  it.each(Object.keys(MODEL_CHAINS) as Array<keyof typeof MODEL_CHAINS>)(
    '%s: три разные ступени, без бесплатных, мёртвых и дорогих маршрутов',
    (mechanic) => {
      const chain = labels(mechanic);
      expect(chain.length).toBeGreaterThanOrEqual(3);
      // campaignRoles повторяет голову (вторая попытка дешёвой ступени до GLM), остальные цепочки без повторов.
      expect(new Set(chain).size).toBe(mechanic === 'campaignRoles' ? chain.length - 1 : chain.length);
      for (const label of chain) {
        expect(label).not.toMatch(/:free$|openrouter\/free|^gemini:|^anthropic:|claude-fable/u);
        expect(isMutableModelAlias(label.slice(label.indexOf(':') + 1))).toBe(false);
      }
    },
  );

  it('маршруты строятся только из названных ступеней с ключом, без хвоста', () => {
    const routes = chainRoutes(MODEL_CHAINS.coach, {
      openai: 'sk-openai-test-key-long-enough',
      openrouter: 'sk-or-test-key-long-enough',
      nvidia: 'nvapi-test-key-long-enough',
      anthropic: 'sk-ant-test-key-long-enough',
    });
    expect(routes.map((route) => `${route.provider}:${route.model}`)).toEqual(labels('coach'));
  });

  it('ступень без ключа пропускается, остальные сохраняют порядок', () => {
    const routes = chainRoutes(MODEL_CHAINS.roleNames, {
      openai: 'sk-openai-test-key-long-enough',
    });
    expect(routes).toEqual([]);
    const withKey = chainRoutes(MODEL_CHAINS.roleNames, { openrouter: 'sk-or-test-key-long-enough' });
    expect(withKey.map((route) => route.model)).toEqual(
      MODEL_CHAINS.roleNames.map((stage) => (stage as { model: string }).model),
    );
  });
});

describe('очередь консультанта по цепочке', () => {
  const input = {
    candidateReference: 'candidate-test-001',
    dataClass: 'personal' as const,
    locale: 'ru-RU' as const,
    phase: 'discovery' as const,
    messages: [{ id: 'message-1', role: 'user' as const, content: 'Что дальше?' }],
  };
  const credentials = {
    openai: 'sk-openai-test-key-long-enough',
    openrouter: 'sk-or-test-key-long-enough',
  };

  it('отказ ступени ведёт к следующей по порядку цепочки', async () => {
    const failing = new Set(['deepseek/deepseek-v4.1-flash-1017', 'deepseek/deepseek-v4.1-flash']);
    const timeouts: number[] = [];
    const provider = buildCoachChainProvider({
      credentials,
      now: () => 1_000,
      buildStage: (route, timeoutMs) => {
        timeouts.push(timeoutMs);
        return {
          async createTurn() {
            if (failing.has(route.model)) {
              throw new CoachProviderError('provider_unavailable', 503, true);
            }
            return turnFrom(route.model);
          },
        };
      },
    });

    const output = await provider.createTurn(input, '11111111-1111-4111-8111-111111111111');

    expect(output.routing?.attempts).toMatchObject([
      { provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash-1017', status: 'failed' },
      { provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash', status: 'failed' },
      { provider: 'openrouter', model: 'z-ai/glm-5.3-flash', status: 'succeeded' },
    ]);
    // Последней ступени некому уступить ход — её потолок длиннее.
    expect(timeouts[2]).toBeGreaterThan(timeouts[0]);
  });

  it('первая ступень отвечает — остальные не вызываются', async () => {
    const called: string[] = [];
    const provider = buildCoachChainProvider({
      credentials,
      buildStage: (route) => ({
        async createTurn() {
          called.push(route.model);
          return turnFrom(route.model);
        },
      }),
    });

    await provider.createTurn(input, '22222222-2222-4222-8222-222222222222');

    expect(called).toEqual(['deepseek/deepseek-v4.1-flash-1017']);
  });

  it('ход Free идёт по цепочке Free, платный — по платной (B579)', async () => {
    const called: string[] = [];
    const provider = buildCoachChainProvider({
      credentials,
      buildStage: (route) => ({
        async createTurn() {
          called.push(route.model);
          return turnFrom(route.model);
        },
      }),
    });

    await provider.createTurn(
      { ...input, modelTier: 'free' },
      '33333333-3333-4333-8333-333333333333',
    );
    await provider.createTurn(input, '44444444-4444-4444-8444-444444444444');

    expect(called).toEqual(['z-ai/glm-5.3-flash', 'deepseek/deepseek-v4.1-flash-1017']);
  });

  it('без ключа OpenRouter сервер стартует, а ход отвечает «провайдер недоступен» (01.12: Luna убрана)', async () => {
    const provider = buildCoachChainProvider({
      credentials: { openai: credentials.openai },
      buildStage: () => ({ async createTurn() { throw new Error('unreachable'); } }),
    });
    await expect(provider.createTurn({} as never, 'k')).rejects.toMatchObject({ code: 'provider_unavailable', statusCode: 503 });
  });
});

function turnFrom(model: string) {
  return {
    provider: 'openai' as const,
    model,
    responseId: `response-${model}`,
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    result: {
      message: `Ответ ${model}`,
      phase: 'discovery' as const,
      memoryCandidates: [],
      nextQuestion: 'Что уточнить?',
      completeness: { known: [], unknown: ['Цель'] },
      safety: { needsHuman: false, reason: null },
      careerTrack: null,
      actionProposals: [],
    },
  };
}
