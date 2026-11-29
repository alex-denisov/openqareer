import { marketSalaryCity } from './marketSalaryEstimate';

export interface ResidenceVacancy {
  readonly location?: string | null;
  readonly isRemote?: boolean;
}

/**
 * B641 (решение владельца 29.11): город проживания идёт в резюме и письмо под вакансию,
 * только когда вакансия в этом же городе. Удалённая вакансия или другой город — города нет:
 * о переезде, праве на работу и визах ничего не утверждаем.
 */
export function residenceForVacancy(
  residence: string | null | undefined,
  vacancy: ResidenceVacancy,
): string | undefined {
  const own = residence?.trim();
  if (!own || vacancy.isRemote) return undefined;
  const city = marketSalaryCity(own)?.toLocaleLowerCase('ru-RU');
  const target = marketSalaryCity(vacancy.location)?.toLocaleLowerCase('ru-RU');
  return city && target && city === target ? own : undefined;
}
