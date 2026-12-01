/**
 * B815 (прод 01.12): модель приписала выручку компании «P&L и бюджету» — число из профиля есть,
 * а относится к другому факту. Сумму письмо называет только в предложении, где есть компания того
 * места работы или слово факта, при котором сумма стоит в профиле.
 */
import { sameCompanyGroup } from './letterCompanyLink';

export interface OwnedLine {
  readonly text: string;
  /** Компания места работы, под заголовком которого стоит строка. */
  readonly employer?: string;
}

/** Строки профиля с компанией из заголовка «## Должность | Компания | …». */
export function ownedLines(candidate: readonly string[]): OwnedLine[] {
  let employer: string | undefined;
  return candidate.map((text) => {
    if (text.startsWith('#')) employer = text.startsWith('## ') ? text.split(' | ')[1] : undefined;
    return { text, ...(employer ? { employer } : {}) };
  });
}

/** Одно понятие на двух языках: письмо бывает английским при русском профиле. */
const CONCEPTS: readonly RegExp[] = [
  /выручк|revenue/iu,
  /бюджет|budget/iu,
  /оборот|turnover/iu,
  /прибыл|profit/iu,
  /p\s?&\s?l/iu,
  /эконом|saving/iu,
  /инвестиц|investment|привлеч|raised/iu,
  /затрат|расход|cost|spend/iu,
  /продаж|sales/iu,
  /сделк|контракт|deal|contract/iu,
  /портфел|portfolio/iu,
];

/** Слова, которые есть при любом факте и ни один из них не называют. */
const GENERIC =
  /^(?:более|свыше|около|почти|поряд|уровн|сумм|объ[её]м|компан|направлен|отвеча|управля|управлен|руковод|довел|довёл|год|лет|мой|моя|over|more|than|about|nearly|compan|managed|manage|led|year|from|with|the|and|for|my|usd|eur|руб|долл|доллар|евро|млн|млрд|тыс|million|billion|thousand)/iu;

const STEM = 5;
const SCRIPTS = [/\p{Script=Cyrillic}/u, /\p{Script=Latin}/u] as const;

function factStems(text: string): string[] {
  return (text.match(/\p{L}{3,}/gu) ?? [])
    .map((word) => word.toLocaleLowerCase())
    .filter((word) => !GENERIC.test(word))
    .map((word) => word.slice(0, STEM));
}

function sharesFact(sentence: string, source: string): boolean {
  // Названо понятие («бюджет») — сумма должна стоять при нём, а не при общем слове вроде «вырос».
  const named = CONCEPTS.filter((concept) => concept.test(sentence));
  if (named.length > 0) return named.some((concept) => concept.test(source));
  const stems = new Set(factStems(source));
  return factStems(sentence).some((stem) => stems.has(stem));
}

/** Слова разных алфавитов не сравнить: без компании такой источник проверить нечем. */
function comparable(sentence: string, source: string): boolean {
  const words = factStems(source);
  return SCRIPTS.some((script) => script.test(sentence) && words.some((word) => script.test(word)));
}

export function belongsToSentence(sentence: string, source: OwnedLine): boolean {
  if (source.employer && sameCompanyGroup(sentence, source.employer)) return true;
  if (sharesFact(sentence, source.text)) return true;
  return !source.employer && !comparable(sentence, source.text);
}
