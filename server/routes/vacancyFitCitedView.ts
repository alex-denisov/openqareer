import type { FastifyReply } from 'fastify';
import type { VacancyFitView } from '../../shared/vacancyFit';
import { citationTitles, vacancyFitCitations } from '../domain/vacancyFitCitations';
import type { VacancyRequirement } from '../domain/vacancyRequirements';
import type { RouteDeps } from './deps';
import { russianNameMap } from './roleSkillNamesStep';

const CYRILLIC = /\p{Script=Cyrillic}/u;
/** Карточку не держим на модели: что не успело, переведётся к следующему чтению (кэш B747). */
export const CITED_TRANSLATION_BUDGET_MS = 2_500;
/** Длиннее — предложение, а не название; переводчик названий его не берёт. */
const NAME_MAX = 200;

const nameOf = (requirement: VacancyRequirement): string =>
  (requirement.label?.trim() || requirement.text).trim();

async function withinBudget(
  work: Promise<ReadonlyMap<string, string>>,
  budgetMs: number,
): Promise<ReadonlyMap<string, string>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<ReadonlyMap<string, string>>((resolve) => {
    timer = setTimeout(() => resolve(new Map()), budgetMs);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * B800 (29.11): названия требований по-русски и у каждого строка «Место · коротко» из профиля.
 * Без результата расчёта вид отдаётся как есть.
 */
export async function vacancyFitCitedView(
  deps: RouteDeps,
  reply: FastifyReply,
  candidateId: string,
  view: VacancyFitView,
  budgetMs = CITED_TRANSLATION_BUDGET_MS,
): Promise<VacancyFitView> {
  const assessments = view.result?.assessments;
  if (!assessments) return view;
  const draft = deps.candidateStore.getSnapshot(candidateId).resume?.draft;
  const labels = view.requirements
    .map(nameOf)
    .filter((name) => !CYRILLIC.test(name) && name.length <= NAME_MAX);
  const roles = (view.result?.implied ?? []).map((item) => item.role);
  const foreign = [...labels, ...roles.filter((role) => !CYRILLIC.test(role))];
  const names = [...new Set([...foreign, ...citationTitles(draft, assessments)])];
  const translated = names.length
    ? await withinBudget(russianNameMap(deps, reply, names), budgetMs)
    : new Map<string, string>();
  const requirements = view.requirements.map((requirement) => {
    const russian = translated.get(nameOf(requirement));
    return russian ? { ...requirement, label: russian } : requirement;
  });
  const cited = vacancyFitCitations({
    requirementIds: view.requirements.map((requirement) => requirement.id),
    assessments,
    draft,
    titles: translated,
  });
  const implied = view.result?.implied?.map((item) => ({
    ...item,
    role: translated.get(item.role) ?? item.role,
  }));
  const result = implied && view.result ? { ...view.result, implied } : view.result;
  return { ...view, requirements, cited, ...(result ? { result } : {}) };
}
