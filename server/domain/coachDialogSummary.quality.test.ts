import { describe, expect, it } from 'vitest';
import type { CoachMessage, CoachTurnInput } from './coach';
import {
  DIALOG_SUMMARY_MAX_CHARS,
  buildDialogSummaryInput,
  foldBatch,
  windowAfterSummary,
  type DialogSummary,
} from './coachDialogSummary';
import {
  COACH_TURN_INPUT_TOKEN_LIMIT,
  estimateCoachTurnTokens,
  fitCoachTurnInput,
} from './coachInputBudget';
import { serializeCoachInput } from './coachInputSerialization';

/**
 * Эталонные длинные диалоги (сид): в начале беседы названы факт, решение и отклонённое предложение,
 * дальше идут реплики по ~900 знаков. Беседа растёт по два сообщения за ход до 60 реплик, окно хода
 * держит последние 30 (как `activeMessages`). Сводку строит детерминированная заглушка: проверен
 * конвейер (пачка → сводка → окно), а не качество живой модели.
 */
interface Seed {
  readonly name: string;
  readonly fact: string;
  readonly decision: string;
  readonly rejected: string;
}

const SEEDS: readonly Seed[] = [
  {
    name: 'зарплата',
    fact: 'ФАКТ: минимум зарплаты 450 000 рублей на руки',
    decision: 'РЕШЕНИЕ: ищем только продуктовые роли',
    rejected: 'ОТКЛОНЕНО: роль проджект-менеджера в аутсорсе',
  },
  {
    name: 'релокация',
    fact: 'ФАКТ: нет права на работу в ЕС и США',
    decision: 'РЕШЕНИЕ: удалёнка из России или ОАЭ',
    rejected: 'ОТКЛОНЕНО: переезд в Берлин по рабочей визе',
  },
  {
    name: 'опыт',
    fact: 'ФАКТ: руководил командой из 14 человек в Россетях',
    decision: 'РЕШЕНИЕ: показываем масштаб 920 млн в первом абзаце',
    rejected: 'ОТКЛОНЕНО: скрывать период без работы',
  },
  {
    name: 'стоп-компании',
    fact: 'ФАКТ: не рассматривает банки и госкомпании',
    decision: 'РЕШЕНИЕ: откликаемся не больше 5 раз в день',
    rejected: 'ОТКЛОНЕНО: холодные письма рекрутёрам',
  },
  {
    name: 'формат',
    fact: 'ФАКТ: готов к гибриду не чаще двух дней в офисе',
    decision: 'РЕШЕНИЕ: письмо короче 900 знаков',
    rejected: 'ОТКЛОНЕНО: тестовые задания дольше 4 часов',
  },
];

const FILLER =
  'Обсудили рынок, сроки поиска, формулировки опыта и подготовку к интервью с учётом прошлых ответов. ';
const TOTAL = 60;
const WINDOW = 30;

function dialog(seed: Seed): CoachMessage[] {
  return Array.from({ length: TOTAL }, (_, index) => {
    const marker =
      index === 0 ? seed.fact : index === 2 ? seed.decision : index === 4 ? seed.rejected : '';
    return {
      id: `${seed.name}-${index}`,
      role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content: `${marker}. ${FILLER.repeat(4)}реплика ${index}`.trim(),
    };
  });
}

const identity = {
  candidateReference: 'candidate-seed-001',
  dataClass: 'personal' as const,
  locale: 'ru-RU' as const,
};
const input = (messages: CoachMessage[], summary?: DialogSummary): CoachTurnInput => ({
  ...identity,
  phase: 'market',
  messages,
  ...(summary ? { dialogSummary: summary } : {}),
});

/** Заглушка модели сводки: переносит помеченные реплики, как делает верная сводка. */
function stubSummarizer(request: CoachTurnInput): string {
  const previous =
    request.stageContext?.replace('Прежняя сводка диалога:\n', '').replace('пока нет', '') ?? '';
  const marked = request.messages.flatMap((m) =>
    m.content.split('. ').filter((s) => /^(ФАКТ|РЕШЕНИЕ|ОТКЛОНЕНО):/.test(s)),
  );
  return [previous, ...marked].filter(Boolean).join('\n').slice(0, DIALOG_SUMMARY_MAX_CHARS);
}

function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  return i;
}

interface Run {
  readonly finalWith: string;
  readonly finalBaseline: string;
  readonly tokensWith: number;
  readonly tokensBaseline: number;
  readonly shareWith: number;
  readonly shareBaseline: number;
  readonly summaryCalls: number;
  readonly summaryCallTokens: number;
}

/** Беседа растёт с 30 до 60 реплик; на каждом ходе окно со сводкой сравнивается с отбрасыванием B580. */
function simulate(seed: Seed): Run {
  const all = dialog(seed);
  let summary: DialogSummary | undefined;
  let previous = { with: '', baseline: '' };
  const shares = { with: [] as number[], baseline: [] as number[] };
  let calls = 0;
  let callTokens = 0;
  let last = { with: '', baseline: '', tokensWith: 0, tokensBaseline: 0 };
  for (let count = 12; count <= TOTAL; count += 2) {
    const seen = all.slice(0, count).slice(-WINDOW);
    const withSummary = fitCoachTurnInput(input(windowAfterSummary(seen, summary), summary));
    const baseline = fitCoachTurnInput(input(seen));
    const a = serializeCoachInput(withSummary);
    const b = serializeCoachInput(baseline);
    if (previous.with) {
      shares.with.push(commonPrefix(previous.with, a) / a.length);
      shares.baseline.push(commonPrefix(previous.baseline, b) / b.length);
    }
    previous = { with: a, baseline: b };
    last = {
      with: a,
      baseline: b,
      tokensWith: estimateCoachTurnTokens(withSummary),
      tokensBaseline: estimateCoachTurnTokens(baseline),
    };
    // После хода: окно после сводки доросло — пачка уходит в сводку.
    const through = summary ? all.findIndex((m) => m.id === summary!.throughMessageId) : -1;
    const batch = foldBatch(all.slice(through + 1, count));
    if (batch.length) {
      const request = buildDialogSummaryInput(identity, summary?.text, batch);
      calls += 1;
      callTokens += estimateCoachTurnTokens(request);
      summary = { text: stubSummarizer(request), throughMessageId: batch[batch.length - 1]!.id };
    }
  }
  const mean = (values: number[]) => values.reduce((x, y) => x + y, 0) / values.length;
  return {
    finalWith: last.with,
    finalBaseline: last.baseline,
    tokensWith: last.tokensWith,
    tokensBaseline: last.tokensBaseline,
    shareWith: mean(shares.with),
    shareBaseline: mean(shares.baseline),
    summaryCalls: calls,
    summaryCallTokens: callTokens,
  };
}

describe.each(SEEDS)('длинный диалог «$name»', (seed) => {
  const run = simulate(seed);

  it('без сводки факт из начала беседы теряется, со сводкой остаётся во входе', () => {
    expect(run.finalBaseline).not.toContain(seed.fact);
    for (const claim of [seed.fact, seed.decision, seed.rejected])
      expect(run.finalWith).toContain(claim);
  });

  it('вход укладывается в потолок и короче, чем при отбрасывании', () => {
    expect(run.tokensWith).toBeLessThanOrEqual(COACH_TURN_INPUT_TOKEN_LIMIT);
    expect(run.tokensWith).toBeLessThan(run.tokensBaseline);
  });

  it('общий префикс между соседними ходами длиннее, чем при отбрасывании: окно меняется раз в несколько ходов', () => {
    expect(run.shareWith).toBeGreaterThan(run.shareBaseline + 0.1);
  });
});

describe('замер на сидовых диалогах', () => {
  it('печатает размер входа, префикс и число вызовов сводки', () => {
    const rows = SEEDS.map((seed) => {
      const run = simulate(seed);
      return `${seed.name}: вход B580 ${run.tokensBaseline}, со сводкой ${run.tokensWith} ток.; общий префикс B580 ${run.shareBaseline.toFixed(2)}, со сводкой ${run.shareWith.toFixed(2)}; вызовов сводки ${run.summaryCalls}, ${run.summaryCallTokens} ток. на входе`;
    });
    process.stdout.write(`\n[замер B-сводка]\n${rows.join('\n')}\n`);
    expect(rows).toHaveLength(SEEDS.length);
  });
});
