import type { ApplicationView } from '../../../../../server/domain/applicationDerivedFields';
import type { StarStoryView } from '../../../../../shared/starStories';
import type { InterviewAsk } from '../../../../../shared/interviewAsks';
import { listApplicationsPool } from '../../../applications/applicationsApi';
import { apiFetch, readDataObject } from '../../../coach/apiClient';
import { getDecisionProfile } from '../../../coach/decisionProfileApi';
import { generateInterviewPrepBrief } from '../../../interview/interviewPrepEngine';
import { getStarStories } from '../../../interview/starStoriesApi';
import type { TariffQuotaStatus } from '../../../tariffs/tariffQuotaApi';
import { formatStatedCompensation } from '../../../vacancies/vacancyCompensation';
import { getB640Company } from '../../companies/companiesApi';
import { getVacancyCard } from '../../vacancies/b640Api';
import { companyFacts, type CompanyFacts } from '../model/companyFacts';
import { trainingQuota } from './trainingQuota';
import {
  answeredQuestions,
  pickLatestHeldResponse,
  pickNextResponse,
  prepVacancy,
  type PrepParagraph,
  type PrepQuestion,
} from '../model/prepModel';

export interface SalaryFloor {
  readonly amount: number;
  readonly currency: string;
}

export interface PrepData {
  readonly response: ApplicationView;
  readonly questions: readonly PrepQuestion[];
  readonly askThem: readonly string[];
  /** B635: вопросов из описания вакансии; `0` — описания нет и вопросы общие. */
  readonly fromDescription: number;
  readonly paragraphs: readonly PrepParagraph[];
  readonly stories: readonly StarStoryView[];
  readonly floor: SalaryFloor | null;
  /** Вилка вакансии отклика словами; `null` — вакансию не прочитали. */
  readonly vacancyPay: string | null;
  readonly company: CompanyFacts;
  /** «Пробные интервью: осталось N из M», как у «Тренировки» (I3). */
  readonly quota: TariffQuotaStatus | null;
}

interface StarPrepView {
  readonly paragraphs: readonly PrepParagraph[];
  /** B635: задачи и требования из описания вакансии. */
  readonly asks?: readonly InterviewAsk[];
}

const starPrepPath = (applicationId: string) =>
  `/api/v1/candidate/applications/${encodeURIComponent(applicationId)}/star-prep`;

/** Истории и планка — дополнение: без них экран показывает вопросы как есть. */
async function optional<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch {
    return null;
  }
}

async function salaryFloor(signal: AbortSignal): Promise<SalaryFloor | null> {
  const profile = await optional(() => getDecisionProfile(signal));
  if (!profile?.salaryFloor) return null;
  return { amount: profile.salaryFloor, currency: profile.salaryCurrency ?? 'RUB' };
}

async function getStarPrep(applicationId: string, signal: AbortSignal): Promise<StarPrepView> {
  return readDataObject<StarPrepView>(await apiFetch(starPrepPath(applicationId), { signal }));
}

export async function putStarPrep(
  applicationId: string,
  paragraphs: readonly PrepParagraph[],
): Promise<readonly PrepParagraph[]> {
  const response = await apiFetch(starPrepPath(applicationId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paragraphs }),
  });
  return (await readDataObject<StarPrepView>(response)).paragraphs;
}

async function vacancyPay(response: ApplicationView, signal: AbortSignal): Promise<string | null> {
  const clusterId = response.clusterId;
  if (!clusterId) return null;
  const card = await optional(() => getVacancyCard(clusterId, signal));
  return card ? formatStatedCompensation(card.cluster.salary) : null;
}

/** «Что известно о компании»: карточка компании платформы по названию из отклика. */
async function loadCompanyFacts(response: ApplicationView): Promise<CompanyFacts> {
  const name = response.vacancy?.companyHidden ? '' : (response.vacancy?.company ?? '').trim();
  const card = name ? await optional(() => getB640Company(name)) : null;
  return companyFacts({
    company: card?.company ?? null,
    clusterId: response.clusterId,
    snapshot: response.vacancy
      ? { vacancy: response.vacancy, savedAt: response.createdAt }
      : null,
  });
}

/** Отклик по адресу; `next` — ближайшее интервью. `null` — такого отклика нет. */
export async function findResponse(
  responseId: string,
  signal: AbortSignal,
): Promise<ApplicationView | null> {
  const pool = await listApplicationsPool({}, signal);
  if (responseId === 'next') return pickNextResponse(pool.items, new Date());
  if (responseId === 'latest') return pickLatestHeldResponse(pool.items, new Date());
  return pool.items.find((item) => item.id === responseId) ?? null;
}

/** Подготовка к интервью отклика; `null` — откликов с интервью нет. */
export async function loadPrep(responseId: string, signal: AbortSignal): Promise<PrepData | null> {
  const response = await findResponse(responseId, signal);
  if (!response) return null;
  const [prep, stories, floor, company, pay, quota] = await Promise.all([
    getStarPrep(response.id, signal),
    optional(() => getStarStories(signal)),
    salaryFloor(signal),
    loadCompanyFacts(response),
    vacancyPay(response, signal),
    trainingQuota(),
  ]);
  const vacancy = prepVacancy(response);
  const brief = generateInterviewPrepBrief({ vacancy, facts: [], asks: prep.asks });
  const common = generateInterviewPrepBrief({ vacancy, facts: [] }).starQuestions;
  return {
    response,
    questions: answeredQuestions(brief.starQuestions, common, prep.paragraphs),
    askThem: brief.counterQuestions,
    fromDescription: brief.fromDescription,
    paragraphs: prep.paragraphs,
    stories: stories?.stories ?? [],
    floor,
    vacancyPay: pay,
    company,
    quota,
  };
}
