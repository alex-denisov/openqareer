import { describe, expect, it } from 'vitest';
import type { CoachMessage, CoachTurnInput } from './coach';
import {
  DIALOG_SUMMARY_MAX_CHARS,
  DIALOG_SUMMARY_REFRESH_AFTER,
  buildDialogSummaryInput,
  uncoveredEvicted,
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
 * дальше идут длинные реплики. Проверяется, что после вытеснения они остаются во входе хода.
 * «Модель» сводки здесь — детерминированная заглушка, которая переносит помеченные реплики: тест
 * проверяет конвейер (вытеснение → сводка → подстановка), а не качество живой модели.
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

function dialog(seed: Seed, count: number): CoachMessage[] {
  return Array.from({ length: count }, (_, index) => {
    const marker =
      index === 0 ? seed.fact : index === 2 ? seed.decision : index === 4 ? seed.rejected : '';
    return {
      id: `${seed.name}-${index}`,
      role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content: `${marker} ${FILLER.repeat(11)}реплика ${index}`.trim(),
    };
  });
}

const input = (messages: CoachMessage[], summary?: DialogSummary): CoachTurnInput => ({
  candidateReference: 'candidate-seed-001',
  dataClass: 'personal',
  locale: 'ru-RU',
  phase: 'market',
  messages,
  ...(summary ? { dialogSummary: summary } : {}),
});

/** Заглушка модели сводки: переносит помеченные реплики, как делает верная сводка. */
function stubSummarizer(request: CoachTurnInput): string {
  const previous =
    request.stageContext?.replace('Прежняя сводка диалога:\n', '').replace('пока нет', '') ?? '';
  const marked = request.messages.flatMap((m) =>
    m.content
      .split('. ')
      .filter((s) => /^(ФАКТ|РЕШЕНИЕ|ОТКЛОНЕНО):/.test(s))
      .map((s) => s.split(' Обсудили')[0]!),
  );
  return [previous, ...marked].filter(Boolean).join('\n').slice(0, DIALOG_SUMMARY_MAX_CHARS);
}

function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  return i;
}

describe.each(SEEDS)('длинный диалог «$name»', (seed) => {
  it('без сводки факт из вытесненной части теряется, со сводкой остаётся во входе', () => {
    const all = dialog(seed, 30);
    const baseline = fitCoachTurnInput(input(all));
    const lost = serializeCoachInput(baseline);
    expect(lost).not.toContain(seed.fact);

    const evicted = all.length - baseline.messages.length;
    const folded = uncoveredEvicted(all, evicted, undefined);
    expect(folded.length).toBeGreaterThanOrEqual(DIALOG_SUMMARY_REFRESH_AFTER);
    const text = stubSummarizer(buildDialogSummaryInput(input(all), undefined, folded));
    const summary: DialogSummary = { text, throughMessageId: folded[folded.length - 1]!.id };

    const kept = fitCoachTurnInput(input(all, summary));
    const serialized = serializeCoachInput(kept);
    for (const claim of [seed.fact, seed.decision, seed.rejected])
      expect(serialized).toContain(claim);
    expect(estimateCoachTurnTokens(kept)).toBeLessThanOrEqual(COACH_TURN_INPUT_TOKEN_LIMIT);
    expect(text.length).toBeLessThanOrEqual(DIALOG_SUMMARY_MAX_CHARS);
  });
});

describe('замер на сидовых диалогах', () => {
  it('размер входа и стабильность префикса: сводка против отбрасывания', () => {
    const rows: string[] = [];
    for (const seed of SEEDS) {
      const all = dialog(seed, 30);
      const full = estimateCoachTurnTokens(input(all));
      const baseline = estimateCoachTurnTokens(fitCoachTurnInput(input(all)));
      const evicted = all.length - fitCoachTurnInput(input(all)).messages.length;
      const folded = uncoveredEvicted(all, evicted, undefined);
      const summary = {
        text: stubSummarizer(buildDialogSummaryInput(input(all), undefined, folded)),
        throughMessageId: folded[folded.length - 1]!.id,
      };
      const withSummary = estimateCoachTurnTokens(fitCoachTurnInput(input(all, summary)));
      const summaryCall = estimateCoachTurnTokens(
        buildDialogSummaryInput(input(all), undefined, folded),
      );
      expect(withSummary).toBeLessThanOrEqual(COACH_TURN_INPUT_TOKEN_LIMIT);
      rows.push(
        `${seed.name}: полный ${full}, B580 ${baseline}, со сводкой ${withSummary}, вызов сводки ${summaryCall} ток., вытеснено ${evicted}`,
      );
    }

    // Рост беседы по два сообщения за ход: доля общего префикса с прошлым ходом.
    const seed = SEEDS[0]!;
    const growth = dialog(seed, 60);
    const shares = { baseline: [] as number[], summary: [] as number[] };
    let previous = { baseline: '', summary: '' };

    let summary: DialogSummary | undefined;
    for (let count = 30; count <= 60; count += 2) {
      const window = growth.slice(Math.max(0, count - 30), count);
      const base = serializeCoachInput(fitCoachTurnInput(input(window)));
      const fittedNoSummary = fitCoachTurnInput(input(window, summary));
      const kept = fittedNoSummary.messages.length;
      const folded = uncoveredEvicted(growth.slice(0, count), count - kept, summary);
      if (folded.length >= DIALOG_SUMMARY_REFRESH_AFTER) {
        summary = {
          text: stubSummarizer(buildDialogSummaryInput(input(window), summary?.text, folded)),
          throughMessageId: folded[folded.length - 1]!.id,
        };
      }
      const withSummary = serializeCoachInput(fitCoachTurnInput(input(window, summary)));
      if (previous.baseline) {
        shares.baseline.push(commonPrefix(previous.baseline, base) / base.length);
        shares.summary.push(commonPrefix(previous.summary, withSummary) / withSummary.length);
      }
      previous = { baseline: base, summary: withSummary };
    }
    const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
    rows.push(
      `общий префикс между ходами: B580 ${mean(shares.baseline).toFixed(2)}, со сводкой ${mean(shares.summary).toFixed(2)}`,
    );
    process.stdout.write(`\n[замер B-сводка]\n${rows.join('\n')}\n`);
    expect(rows.length).toBe(SEEDS.length + 1);
  });
});
