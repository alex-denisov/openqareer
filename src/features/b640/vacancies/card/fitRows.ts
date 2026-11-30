import type {
  VacancyFitRequirementAssessment,
  VacancyFitView,
} from '../../../../../shared/vacancyFit';
import { vacancyFitPercent } from '../../../../../shared/vacancyFitPercent';
import {
  countedSkillRequirements,
  requirementVerdict,
  wishRequirements,
} from '../../../vacancies/vacancyRequirementChips';
import { pluralRu } from '../format';

export type FitStatus = VacancyFitRequirementAssessment['status'];

export interface FitRow {
  readonly id: string;
  readonly text: string;
  readonly status: FitStatus;
  /** Цитата из профиля или короткая пометка статуса. */
  readonly evidence: string;
  /** Есть смысл вести на проверку навыка. */
  readonly canCheck: boolean;
}

/** busy — считаем, err — не посчитано, none — нет профиля, few — считать не из чего, ready — есть процент. */
export type FitBlockState = 'busy' | 'err' | 'none' | 'few' | 'ready';

const BUSY_STATES: readonly VacancyFitView['state'][] = ['processing', 'retrying', 'refreshing'];

export function fitBlockState(
  view: VacancyFitView | undefined,
  readFailed: boolean,
): FitBlockState {
  if (vacancyFitPercent(view) !== null) return 'ready';
  if (!view) return readFailed ? 'err' : 'busy';
  if (BUSY_STATES.includes(view.state)) return 'busy';
  if (view.state === 'failed' || view.state === 'not_requested') return 'err';
  if (view.result?.reason === 'no_eligible_facts') return 'none';
  return 'few';
}

function evidenceText(
  status: FitStatus,
  quote: string | undefined,
  impliedRole: string | undefined,
): string {
  if (status === 'matched') {
    return quote ?? (impliedRole ? `следует из опыта: ${impliedRole}` : '');
  }
  if (status === 'partial') return quote ? `частично · ${quote}` : 'частично';
  return status === 'unknown' ? 'неизвестно' : 'нет в профиле';
}

/**
 * B800 (29.11): строка у требования — «Место · коротко» по-русски из `view.cited`; сырая цитата
 * резюме идёт, только пока сервер не прислал `cited` (старый ответ). Нет строки — нет цитаты.
 */
function quoteOf(
  view: VacancyFitView | undefined,
  id: string,
  evidence: readonly { readonly quote: string }[],
): string | undefined {
  return view?.cited ? view.cited[id] : evidence[0]?.quote;
}

/**
 * Требования, по которым посчитан процент, с тем же вердиктом, что у предложения над списком
 * (навык, следующий из опыта, — «есть»); условия и обязанности в список не идут.
 */
export function fitRows(view: VacancyFitView | undefined): readonly FitRow[] {
  return countedSkillRequirements(view).map((requirement) => {
    const { status, evidence, impliedRole } = requirementVerdict(view, requirement.id);
    return {
      id: requirement.id,
      text: requirement.label?.trim() || requirement.text,
      status,
      evidence: evidenceText(status, quoteOf(view, requirement.id, evidence), impliedRole),
      canCheck: status === 'partial' || status === 'unknown',
    };
  });
}

/** Пожелания, которых профиль не показывает: в «Требованиях» отдельно и вне счёта. */
export function wishRows(view: VacancyFitView | undefined): readonly FitRow[] {
  return wishRequirements(view).map((requirement) => {
    const { status, evidence } = requirementVerdict(view, requirement.id);
    const partial = status === 'partial';
    return {
      id: requirement.id,
      text: requirement.label?.trim() || requirement.text,
      status: partial ? status : ('unknown' as const),
      evidence: partial
        ? evidenceText(status, quoteOf(view, requirement.id, evidence), undefined)
        : 'желательно',
      canCheck: false,
    };
  });
}

/** Строки карточки: посчитанные, за ними пожелания. */
export function listedRows(view: VacancyFitView | undefined): readonly FitRow[] {
  return [...fitRows(view), ...wishRows(view)];
}

/** «Требования: 6 из 7 есть в профиле»; без процента — «Требования · 7» (v04h). */
export function requirementsLabel(view: VacancyFitView | undefined): string {
  const coverage = view?.result?.coverage;
  if (vacancyFitPercent(view) === null || !coverage) {
    return `Требования · ${fitRows(view).length}`;
  }
  return `Требования: ${coverage.matched} из ${coverage.total} есть в профиле`;
}

/** «7 требований» под списком: только число из данных, без площадки и даты (решение владельца 30.11). */
export function countLine(view: VacancyFitView | undefined): string {
  const count = fitRows(view).length;
  return `${count} ${pluralRu(count, 'требование', 'требования', 'требований')}`;
}
