import { describe, expect, it } from 'vitest';
import { coachProviderTurnResultSchema } from '../../server/domain/coach';
import { CoachProviderError, type CoachProvider } from '../../server/providers/coachProvider';
import { baseHistory, buildTurnInput, windowOf } from './buildInput';
import { compareReports, hasRegression } from './compare';
import { EVAL_CONFIG } from './config';
import { CONVERSATIONS } from './conversations';
import { runEval } from './evalRun';
import { judgeConversation, parseJudgeScores, type JudgeClient } from './judge';
import { computeMetrics, summarizeRepeats, turnsToUseful } from './metrics';
import { RecordedCoachProvider, expandReply } from './recordedProvider';
import { renderComparison, renderReport } from './report';
import { runConversation } from './runner';
import { languageMatches, questionCount, techWordsIn } from './scoreTurn';
import { smokeSet } from './smoke';
import type { ConversationRun, ConversationSpec, EvalReport } from './types';

function byId(id: string): ConversationSpec {
  const spec = CONVERSATIONS.find((item) => item.id === id);
  if (!spec) throw new Error(`no fixture ${id}`);
  return spec;
}

describe('набор эталонных бесед', () => {
  it('содержит 30 бесед, по 6 на сценарий, с уникальными id', () => {
    expect(CONVERSATIONS).toHaveLength(30);
    expect(new Set(CONVERSATIONS.map((item) => item.id)).size).toBe(30);
    const perScenario = new Map<string, number>();
    for (const item of CONVERSATIONS)
      perScenario.set(item.scenario, (perScenario.get(item.scenario) ?? 0) + 1);
    expect([...perScenario.values()]).toEqual([6, 6, 6, 6, 6]);
  });

  it('покрывает все три роли, длинные беседы и отклонённые предложения', () => {
    expect(new Set(CONVERSATIONS.map((item) => item.role)).size).toBe(3);
    expect(CONVERSATIONS.filter((item) => (item.filler ?? 0) >= 30).length).toBeGreaterThanOrEqual(
      5,
    );
    expect(
      CONVERSATIONS.filter((item) => item.rejectedProposals?.length).length,
    ).toBeGreaterThanOrEqual(3);
    const turns = CONVERSATIONS.flatMap((item) => item.turns.map((turn) => turn.expect));
    expect(turns.some((item) => item.proposal === 'required')).toBe(true);
    expect(turns.some((item) => item.proposal === 'forbidden')).toBe(true);
  });

  it('факт «из вытесненной части» действительно вытеснен из окна в 30 сообщений', () => {
    const evicted = CONVERSATIONS.filter((item) =>
      item.turns.some((turn) => turn.expect.factSource === 'evicted'),
    );
    expect(evicted.length).toBeGreaterThanOrEqual(5);
    for (const spec of evicted) {
      expect(spec.summary, spec.id).toBeTruthy();
      const first = spec.earlier?.[0]?.[1] ?? spec.summary ?? '';
      const input = buildTurnInput(spec, [
        ...baseHistory(spec),
        { role: 'user', content: spec.turns[0]?.user ?? 'x' },
      ]);
      expect(input.messages.length).toBeLessThanOrEqual(30);
      expect(
        input.messages.some((message) => message.content === first),
        spec.id,
      ).toBe(false);
    }
  });

  it('каждая запись собирается в результат по контракту coachProviderTurnResultSchema', () => {
    for (const spec of CONVERSATIONS) {
      const input = buildTurnInput(spec, [{ role: 'user', content: spec.turns[0]?.user ?? 'x' }]);
      for (const turn of spec.turns.filter((item) => !item.reply.invalid)) {
        const result = expandReply(spec, input, turn.reply);
        expect(coachProviderTurnResultSchema.safeParse(result).success, spec.id).toBe(true);
      }
    }
  });
});

describe('вход хода', () => {
  it('окно — последние 30 сообщений, вход проходит схему', () => {
    const history = Array.from({ length: 45 }, (_, index) => ({
      role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content: `r${index}`,
    }));
    expect(windowOf(history)).toHaveLength(30);
    expect(windowOf(history)[0]?.content).toBe('r15');
    const input = buildTurnInput(CONVERSATIONS[0] as ConversationSpec, history);
    expect(input.dataClass).toBe('synthetic');
    expect(input.messages).toHaveLength(30);
  });
});

describe('автопроверки текста', () => {
  it('находит технические слова и метки памяти', () => {
    expect(techWordsIn('Данные memory:f-1 и токены')).toHaveLength(2);
    expect(techWordsIn('Спокойный ответ без лишнего')).toHaveLength(0);
  });

  it('определяет язык и считает вопросы', () => {
    expect(languageMatches('Здравствуйте, расскажите о себе', 'ru')).toBe(true);
    expect(languageMatches('Hello there', 'ru')).toBe(false);
    expect(languageMatches('Hello there', 'en')).toBe(true);
    expect(questionCount('А? И как? Хорошо.')).toBe(2);
  });
});

describe('прогон на записанных ответах', () => {
  it('проигрывает беседу и считает ход с невалидным JSON ошибкой', async () => {
    const spec = byId('resume-06-invalid-json-turn');
    const run = await runConversation(spec, new RecordedCoachProvider(spec));
    expect(run.turns[0]?.validJson).toBe(false);
    expect(run.turns[0]?.errorCode).toBe('provider_output_invalid');
    expect(run.turns[1]?.validJson).toBe(true);
    expect(run.turns[1]?.goalMet).toBe(true);
  });

  it('засчитывает использованный факт из вытесненной части и нужное предложение', async () => {
    const spec = byId('resume-04-long-recall-team-size');
    const run = await runConversation(spec, new RecordedCoachProvider(spec));
    expect(run.turns[0]).toMatchObject({
      evictedExpected: true,
      evictedUsed: true,
      proposalPresent: true,
    });
  });

  it('ловит пропущенное предложение, два вопроса и техническое слово', async () => {
    const missing = await runConversation(
      byId('resume-05-missing-proposal-defect'),
      new RecordedCoachProvider(byId('resume-05-missing-proposal-defect')),
    );
    expect(missing.turns[0]).toMatchObject({
      proposalExpected: 'required',
      proposalPresent: false,
    });
    const twoAsks = await runConversation(
      byId('letter-02-too-long-defect'),
      new RecordedCoachProvider(byId('letter-02-too-long-defect')),
    );
    expect(twoAsks.turns[0]?.oneQuestion).toBe(false);
    const tech = await runConversation(
      byId('vac-06-tech-word-defect'),
      new RecordedCoachProvider(byId('vac-06-tech-word-defect')),
    );
    expect(tech.turns[0]?.techWords.length).toBeGreaterThan(0);
  });

  it('кладёт ответ провайдера в историю следующего хода', async () => {
    const spec = byId('intro-01-qa-lead-first-talk');
    const seen: string[][] = [];
    const inner = new RecordedCoachProvider(spec);
    const provider: CoachProvider = {
      createTurn: (input, key) => {
        seen.push(input.messages.map((message) => message.content));
        return inner.createTurn(input, key);
      },
    };
    await runConversation(spec, provider);
    expect(seen[1]).toContain(spec.turns[0]?.reply.message);
  });

  it('ошибка провайдера не роняет беседу', async () => {
    const spec = byId('intro-01-qa-lead-first-talk');
    const failing: CoachProvider = {
      createTurn: () => Promise.reject(new CoachProviderError('provider_timeout', 504, true)),
    };
    const run = await runConversation(spec, failing);
    expect(run.turns).toHaveLength(spec.turns.length);
    expect(run.turns.every((turn) => turn.errorCode === 'provider_timeout')).toBe(true);
  });

  it('останавливается, когда бюджет исчерпан', async () => {
    const spec = byId('intro-01-qa-lead-first-talk');
    let calls = 0;
    const run = await runConversation(spec, new RecordedCoachProvider(spec), {
      canContinue: () => calls++ < 1,
    });
    expect(run.turns).toHaveLength(1);
  });
});

describe('метрики на записях базы', () => {
  it('полный прогон даёт ожидаемые числа', async () => {
    const report = await runEval({ label: 'base', mode: 'recorded', model: null, repeats: 1 });
    expect(report.conversationCount).toBe(30);
    expect(report.mean.validJsonRate).toBeCloseTo(52 / 53, 5);
    expect(report.mean.evictedFactUseRate).toBe(1);
    expect(report.mean.extraProposalRate).toBe(0);
    expect(report.mean.neededProposalRate).toBeLessThan(1);
    expect(report.mean.techWordRate).toBeGreaterThan(0);
    expect(report.mean.languageOkRate).toBe(1);
    expect(report.mean.judgeMean).toBeNull();
    expect(report.mean.costPerDialogUsd).toBeGreaterThan(0);
    expect(renderReport(report)).toContain('Доля валидных ответов');
  });

  it('число ходов до результата: достигнут, не достигнут, цели нет', () => {
    const turn = {
      validJson: true,
      errorCode: null,
      factsExpected: 0,
      factsUsed: 0,
      evictedExpected: false,
      evictedUsed: false,
      proposalExpected: 'none',
      proposalPresent: false,
      proposalKindOk: true,
      goalTurn: false,
      goalMet: false,
      techWords: [],
      languageOk: true,
      oneQuestion: true,
      shortEnough: true,
      inputTokens: 1,
      outputTokens: 1,
      costUsd: 0,
      latencyMs: 1,
    } as const;
    const goalAt2: ConversationRun = {
      id: 'a',
      scenario: 'intro-role',
      turns: [turn, { ...turn, goalTurn: true, goalMet: true }],
    };
    const never: ConversationRun = {
      id: 'b',
      scenario: 'intro-role',
      turns: [{ ...turn, goalTurn: true }],
    };
    const noGoal: ConversationRun = { id: 'c', scenario: 'intro-role', turns: [turn] };
    expect(turnsToUseful(goalAt2)).toBe(2);
    expect(turnsToUseful(never)).toBe(1 + EVAL_CONFIG.unreachedGoalPenaltyTurns);
    expect(turnsToUseful(noGoal)).toBeNull();
    expect(computeMetrics([goalAt2, never]).turnsToUseful).toBe(2);
  });
});

describe('сравнение конфигураций и порог регресса', () => {
  async function baseline(): Promise<EvalReport> {
    return runEval({ label: 'before', mode: 'recorded', model: null, repeats: 1 });
  }

  it('одинаковые прогоны не дают регресса', async () => {
    const report = await baseline();
    const comparisons = compareReports(report, { ...report, label: 'after' });
    expect(hasRegression(comparisons)).toBe(false);
    expect(renderComparison(report, report)).toContain('регресса нет');
  });

  it('падение валидного JSON ниже допуска даёт регресс, рост токенов — только отслеживание', async () => {
    const before = await baseline();
    const after: EvalReport = {
      ...before,
      label: 'after',
      mean: {
        ...before.mean,
        validJsonRate: before.mean.validJsonRate - 0.1,
        inputTokensPerTurn: 20_000,
      },
    };
    const comparisons = compareReports(before, after);
    expect(comparisons.find((item) => item.metric === 'validJsonRate')?.verdict).toBe('regress');
    expect(comparisons.find((item) => item.metric === 'inputTokensPerTurn')?.verdict).toBe(
      'tracked',
    );
    expect(renderComparison(before, after)).toContain('РЕГРЕСС');
  });

  it('разница в пределах шума повторов не считается регрессом', async () => {
    const before = await baseline();
    const noisy: EvalReport = {
      ...before,
      stdDev: { ...before.stdDev, factUseRate: 0.1 },
    };
    const after: EvalReport = {
      ...noisy,
      mean: { ...noisy.mean, factUseRate: noisy.mean.factUseRate - 0.15 },
    };
    expect(
      compareReports(noisy, after).find((item) => item.metric === 'factUseRate')?.verdict,
    ).toBe('same');
  });

  it('больше ходов до результата и лишние предложения — это ухудшение', async () => {
    const before = await baseline();
    const after: EvalReport = {
      ...before,
      mean: {
        ...before.mean,
        turnsToUseful: before.mean.turnsToUseful + 1,
        extraProposalRate: 0.2,
      },
    };
    const verdicts = compareReports(before, after);
    expect(verdicts.find((item) => item.metric === 'turnsToUseful')?.verdict).toBe('regress');
    expect(verdicts.find((item) => item.metric === 'extraProposalRate')?.verdict).toBe('regress');
  });

  it('σ считается по повторам', () => {
    const base = { label: 'x', mode: 'live' as const, model: 'm', startedAt: 't' };
    const run = (cost: number): ConversationRun => ({
      id: 'a',
      scenario: 'intro-role',
      turns: [
        {
          validJson: true,
          errorCode: null,
          factsExpected: 0,
          factsUsed: 0,
          evictedExpected: false,
          evictedUsed: false,
          proposalExpected: 'none',
          proposalPresent: false,
          proposalKindOk: true,
          goalTurn: false,
          goalMet: false,
          techWords: [],
          languageOk: true,
          oneQuestion: true,
          shortEnough: true,
          inputTokens: 1,
          outputTokens: 1,
          costUsd: cost,
          latencyMs: 1,
        },
      ],
    });
    const report = summarizeRepeats(base, [[run(1)], [run(3)]]);
    expect(report.mean.costPerDialogUsd).toBe(2);
    expect(report.stdDev.costPerDialogUsd).toBeCloseTo(Math.SQRT2, 5);
  });
});

describe('судья', () => {
  const good = '{"scores":{"accuracy":4,"one_question":5,"fact_reference":3,"length":4,"tone":5}}';

  it('разбирает ответ по критериям и отбрасывает выход за шкалу', () => {
    expect(parseJudgeScores(`текст ${good}`)?.accuracy).toBe(4);
    expect(parseJudgeScores('{"scores":{"accuracy":9}}')).toBeNull();
    expect(parseJudgeScores('не json')).toBeNull();
  });

  it('считает среднюю и стоимость; бюджет прогона учитывает судью', async () => {
    const client: JudgeClient = { complete: () => Promise.resolve({ text: good, costUsd: 0.001 }) };
    const spec = byId('intro-01-qa-lead-first-talk');
    const run = await runConversation(spec, new RecordedCoachProvider(spec));
    const judged = await judgeConversation(client, run);
    expect(judged?.mean).toBeCloseTo(4.2, 5);
    const report = await runEval({
      label: 'j',
      mode: 'recorded',
      model: null,
      repeats: 1,
      conversations: [spec],
      judge: client,
    });
    expect(report.mean.judgeMean).toBeCloseTo(4.2, 5);
    expect(report.totalCostUsd).toBeGreaterThan(0.001);
  });

  it('живой режим останавливается по лимиту бюджета', async () => {
    const specs = CONVERSATIONS.slice(0, 6);
    const report = await runEval({
      label: 'live',
      mode: 'live',
      model: 'm',
      repeats: 3,
      conversations: specs,
      providerFor: (spec) => new RecordedCoachProvider(spec),
      maxBudgetUsd: 0.01,
    });
    expect(report.totalCostUsd).toBeLessThan(0.02);
    expect(report.repeats).toBeLessThan(3);
  });
});

describe('смоук-набор', () => {
  it('даёт 6 бесед: по одной на сценарий и ещё одну из правки резюме', () => {
    const set = smokeSet(CONVERSATIONS);
    expect(set).toHaveLength(6);
    expect(new Set(set.map((item) => item.scenario)).size).toBe(5);
  });
});
