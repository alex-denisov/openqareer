/**
 * B594: подсказки разделов кабинета B640. Раздел показывается кандидату один
 * раз при первом заходе; флаг «показано» хранится на сервере, чтобы веб и .app
 * видели одно и то же.
 */
export const HINT_SECTIONS = ['today', 'profile', 'career', 'vacancies', 'responses'] as const;

export type HintSection = (typeof HINT_SECTIONS)[number];

export function isHintSection(value: unknown): value is HintSection {
  return typeof value === 'string' && (HINT_SECTIONS as readonly string[]).includes(value);
}

/** Что сервер знает о кандидате для выбора шагов (опыт и роль знает черновик резюме). */
export interface SectionHintsState {
  /** Разделы, где подсказка уже показана. */
  readonly shown: readonly HintSection[];
  /** У кандидата есть хотя бы один отправленный отклик. */
  readonly hasResponses: boolean;
  /** Есть интервью с датой в будущем. */
  readonly interviewScheduled: boolean;
}
