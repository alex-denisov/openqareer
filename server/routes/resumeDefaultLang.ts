import type { ResumeEditChoices, ResumeLang } from '../../shared/resumeVacancyEdits';
import { documentLang, translateDocument } from '../domain/resumeTranslation';
import { tailorResumeSlice } from '../domain/resumeVacancyEdits';
import type { VacancyCluster } from '../domain/unifiedVacancy';
import { detectVacancyLanguage } from '../domain/vacancyPitchService';
import { hasAttachableResume, letterResumeKind, targetedSliceFor } from './letterApprovalResume';
import type { RouteDeps } from './deps';
import type { ResumeEditDeps } from './resumeEditRoutes';
import { readVacancyFitTarget } from './vacancyFitContext';
import { currentMaster } from './resumeMaster';

/** Первый перевод всего резюме: десятки строк параллельно. */
export const TRANSLATION_BUDGET_MS = 40_000;

type Slice = ReturnType<typeof targetedSliceFor>;

export function vacancyLang(deps: Pick<RouteDeps, 'multiSourceEngine'>, cluster: VacancyCluster): ResumeLang {
  return detectVacancyLanguage({
    id: cluster.id,
    title: cluster.canonicalTitle,
    company: cluster.canonicalCompany,
    description: readVacancyFitTarget(deps, cluster.id)?.description || cluster.descriptionSummary,
  });
}

/** Пока кандидат не выбрал язык сам, резюме — на языке вакансии. */
export function withVacancyLang(
  deps: Pick<RouteDeps, 'multiSourceEngine'>,
  choices: ResumeEditChoices,
  slice: Slice,
  cluster: VacancyCluster,
): ResumeEditChoices {
  if (choices.lang) return choices;
  const lang = vacancyLang(deps, cluster);
  return lang === documentLang(slice.document) ? choices : { ...choices, lang };
}

/**
 * Решения для сборки резюме; резюме заранее переведено на язык вакансии или на язык, выбранный
 * кандидатом. Перевод не собрался — готовые строки хранятся, недостающие спрашиваются при следующем
 * открытии.
 */
export async function prepareVacancyLang(
  deps: ResumeEditDeps,
  candidateId: string,
  cluster: VacancyCluster,
): Promise<ResumeEditChoices> {
  const stored = deps.resumeEdits.read(candidateId, cluster.id);
  const master = currentMaster(deps, candidateId);
  if (letterResumeKind(deps, candidateId) === 'master') return stored;
  if (!hasAttachableResume(master.document)) return stored;
  const slice = targetedSliceFor(master, cluster);
  const { lang } = withVacancyLang(deps, stored, slice, cluster);
  if (!lang || lang === documentLang(slice.document)) return stored;
  const { document } = tailorResumeSlice(slice, stored);
  const known = stored.translations ?? {};
  // Недостающие строки спрашиваются при каждом открытии; когда их нет, модель не зовётся.
  const { translations } = await translateDocument(
    document,
    lang,
    known,
    deps.experienceFactRewriter,
    TRANSLATION_BUDGET_MS,
  );
  const latest = deps.resumeEdits.read(candidateId, cluster.id);
  const next = { ...latest, translations: { ...latest.translations, ...translations } };
  if (Object.keys(translations).length > Object.keys(known).length) {
    deps.resumeEdits.save(candidateId, cluster.id, next, new Date().toISOString());
  }
  return withVacancyLang(deps, next, slice, cluster);
}
