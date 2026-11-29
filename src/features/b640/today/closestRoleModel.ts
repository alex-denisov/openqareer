import type { ProposedRole } from '../../../../shared/roleProposals';
import { formatVacancyCount } from '../../career-map/careerWageFork';
import { mapProposedRoleToCareerRole } from '../../career-map/roleHypothesisAdapter';
import { sourcesLine } from '../career/rolesModel';

/** s03c: ближайшая роль — вилка по выборке и сколько её требований осталось подтвердить. */
export interface ClosestRoleFork {
  readonly title: string;
  /** «380–520 тыс. ₽»; `null` — зарплат в выборке мало. */
  readonly wage: string | null;
  /** «96 вакансий за 30 дней · на 10.11». */
  readonly line: string | null;
  /** Как посчитана вилка; `null` — вилки нет. */
  readonly tip: string | null;
  /** Частые требования роли, которые профиль ещё не подтверждает. */
  readonly factsLeft: number;
}

function wageSample(role: ProposedRole): number {
  const conf = role.confirmation;
  return conf.state === 'observed' ? (conf.wage?.sampleSize ?? 0) : 0;
}

function vacanciesWithWage(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  return `${count} ${mod10 === 1 && mod100 !== 11 ? 'вакансии' : 'вакансиям'}`;
}

export function closestRoleFork(role: ProposedRole): ClosestRoleFork {
  const model = mapProposedRoleToCareerRole(role, {
    acceptedTitle: null,
    offersDismissed: [],
    checkedTitles: [],
    checkedSkills: {},
  });
  const label = role.titleRu || role.title;
  const sample = wageSample(role);
  const asOf = model.observedDate ? ` · на ${model.observedDate}` : '';
  const sources = sourcesLine(model.sources);
  return {
    title: `Ближе всего — роль «${label}»`,
    wage: model.isWageCalculated ? model.wageDisplay : null,
    line:
      model.vacancyCount > 0 ? `${formatVacancyCount(model.vacancyCount)} за 30 дней${asOf}` : null,
    tip: model.isWageCalculated
      ? `Вилка — по ${vacanciesWithWage(sample)} с указанной зарплатой${sources ? ` на ${sources}` : ''} за 30 дней${model.observedDate ? `, на ${model.observedDate}` : ''}. ${label}.`
      : null,
    factsLeft: model.missingItems.length,
  };
}
