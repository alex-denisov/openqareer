import type { VacancyFitView } from '../../../../../shared/vacancyFit';
import { vacancyFitPercent, vacancyFitTier } from '../../../../../shared/vacancyFitPercent';
import { fitRows, type FitRow } from './fitRows';

/**
 * «Вывод консультанта» на шаге «Отклик» (a02d) из того же разбора требований,
 * что и процент, без вызова модели: решение, самое сильное совпадение и вопрос,
 * к которому готовиться. Названия требований в кавычках — без склонения.
 */

const OPENING: Record<ReturnType<typeof vacancyFitTier>, string> = {
  hi: 'Стоит откликаться',
  good: 'Стоит откликаться',
  mid: 'Можно откликаться с оговоркой',
  low: 'Скорее не стоит',
};

interface Ranked extends FitRow {
  readonly rank: number;
}

/** Обязательное требование первым, затем важное, затем по порядку текста. */
function ranked(view: VacancyFitView, rows: readonly FitRow[]): Ranked[] {
  const byId = new Map(view.requirements.map((item) => [item.id, item]));
  return rows
    .map((row) => {
      const requirement = byId.get(row.id);
      const mandatory = requirement?.hard || requirement?.stopFactor ? 2 : 0;
      return { ...row, rank: mandatory + (requirement?.importance === 'high' ? 1 : 0) };
    })
    .sort((a, b) => b.rank - a.rank);
}

function question(missing: Ranked | undefined, partial: Ranked | undefined): string | null {
  if (missing)
    return `Спросят про «${missing.text}» — в профиле этого нет, готовьте честный ответ.`;
  if (partial)
    return `Спросят про «${partial.text}» — в профиле это есть частично, подготовьте пример.`;
  return null;
}

interface Verdict {
  readonly opening: string;
  readonly count: string;
  readonly rows: readonly Ranked[];
}

function verdictOf(view: VacancyFitView | undefined): Verdict | null {
  const percent = vacancyFitPercent(view);
  if (percent === null) return null;
  const { matched, total } = view!.result!.coverage;
  return {
    opening: OPENING[vacancyFitTier(percent)],
    count: `${matched} из ${total} требований есть в профиле`,
    rows: ranked(view!, fitRows(view)),
  };
}

export function coachVerdict(view: VacancyFitView | undefined): string | null {
  const verdict = verdictOf(view);
  if (!verdict) return null;
  const { opening, count, rows } = verdict;
  const strongest = rows.find((row) => row.status === 'matched');
  const head = strongest
    ? `${opening}: ${count}, самое сильное — «${strongest.text}».`
    : `${opening}: ${count}.`;
  const tail = question(
    rows.find((row) => row.status === 'unmatched'),
    rows.find((row) => row.status === 'partial'),
  );
  return tail ? `${head} ${tail}` : head;
}

/** Окно «Почему N %» (v04o): «Стоит откликаться: 6 из 7 требований есть в профиле, включая …». */
export function fitSheetVerdict(view: VacancyFitView | undefined): string | null {
  const verdict = verdictOf(view);
  if (!verdict) return null;
  const strongest = verdict.rows.find((row) => row.status === 'matched');
  const tail = strongest ? `, включая «${strongest.text}»` : '';
  return `${verdict.opening}: ${verdict.count}${tail}.`;
}
