import type { B640ContactMessageKind } from '../../../../../shared/b640ContactMessage';
import type {
  ConnectionCirclePath,
  ConnectionCirclePerson,
} from '../../../vacancies/vacancyLetterApi';

/**
 * B808 (o02g): письмо через знакомого. Кандидат выбирает знакомого в компании вакансии или того,
 * кто знает её рекрутёра; платформа готовит ему сообщение с просьбой, кандидат правит и отправляет сам.
 */
export type ReferralKind = Extract<B640ContactMessageKind, 'known_contact' | 'ask_introduction'>;

export interface ReferralPick {
  /** Контакт кандидата, которому пишем. */
  readonly contactId: string;
  readonly kind: ReferralKind;
  /** Кому пишем — знакомый. */
  readonly via: ConnectionCirclePerson;
  /** С кем знакомый может познакомить; знакомому в самой компании — никого. */
  readonly target: ConnectionCirclePerson | null;
}

const CYRILLIC_NAME = /^[А-ЯЁ][а-яё-]+$/u;
const MALE_NAMES_ENDING_IN_A = new Set(['Никита', 'Илья', 'Кузьма', 'Фома', 'Лука', 'Савва']);
/** Записи без связи: их не показываем в подсказке «Где пересеклись». */
const NO_RELATION = new Set([
  'Контакт указан кандидатом.',
  'Контакт из импортированного списка LinkedIn',
  'Прямой контакт подтверждён кандидатом.',
]);

const givenName = (fullName: string): string => fullName.trim().split(/\s+/u)[0] ?? '';
const isFemale = (name: string) => /[ая]$/u.test(name) && !MALE_NAMES_ENDING_IN_A.has(name);

/** «Анна» → «Анне», «Игорь» → «Игорю»; имя не кириллицей — как есть. */
export function dativeGivenRu(fullName: string): string {
  const name = givenName(fullName);
  if (!CYRILLIC_NAME.test(name)) return name;
  if (/ия$/u.test(name)) return `${name.slice(0, -1)}и`;
  if (/[ая]$/u.test(name)) return `${name.slice(0, -1)}е`;
  if (/[йь]$/u.test(name)) return `${name.slice(0, -1)}ю`;
  return `${name}у`;
}

/** «Анна» → «Анной», «Мария» → «Марией», «Игорь» → «Игорем», «Иван» → «Иваном»; не кириллицей — как есть. */
export function instrumentalGivenRu(fullName: string): string {
  const name = givenName(fullName);
  if (!CYRILLIC_NAME.test(name)) return name;
  if (/я$/u.test(name) || /[жшчщц]а$/u.test(name)) return `${name.slice(0, -1)}ей`;
  if (/а$/u.test(name)) return `${name.slice(0, -1)}ой`;
  if (isFemale(name)) return name;
  if (/[йь]$/u.test(name)) return `${name.slice(0, -1)}ем`;
  return `${name}ом`;
}

/** Знакомый, которому пишем: в пути — следующий после кандидата. */
function viaOf(path: ConnectionCirclePath): ConnectionCirclePerson {
  return path.circle === 2 ? (path.path[1] ?? path.recipient) : path.recipient;
}

/** Варианты «Кому» для одного пути со знакомым: просьбы различаются, знакомый тот же. */
export function referralPicks(path: ConnectionCirclePath): readonly ReferralPick[] {
  if (!path.contactId || path.circle === 3) return [];
  const via = viaOf(path);
  if (path.circle === 1)
    return [{ contactId: path.contactId, kind: 'known_contact', via, target: null }];
  const target = path.recipient;
  return [
    { contactId: path.contactId, kind: 'ask_introduction', via, target },
    { contactId: path.contactId, kind: 'known_contact', via, target },
  ];
}

/** Подпись варианта «Кому», как в макете o02g. */
export function referralLabel(pick: ReferralPick): string {
  const whom = dativeFullRu(pick.via.fullName);
  if (!pick.target) return `${whom} — рекомендовать вас`;
  return pick.kind === 'ask_introduction'
    ? `${whom} — попросить познакомить с ${instrumentalGivenRu(pick.target.fullName)}`
    : `${whom} — рекомендовать вас ${dativeGivenRu(pick.target.fullName)}`;
}

/** «Игорю Шаталову»: дательный только у русских имён из двух слов; иначе имя как в карточке. */
export function dativeFullRu(fullName: string): string {
  const words = fullName.trim().split(/\s+/u);
  if (words.length !== 2 || !words.every((word) => CYRILLIC_NAME.test(word)))
    return fullName.trim();
  const [given, surname] = words as [string, string];
  const female = isFemale(given);
  const dativeSurname = female
    ? /(ова|ева|ёва|ина|ына)$/u.test(surname)
      ? `${surname.slice(0, -1)}ой`
      : surname
    : /(ский|цкий)$/u.test(surname)
      ? `${surname.slice(0, -2)}ому`
      : /[бвгджзклмнпрстфхцчшщ]$/u.test(surname)
        ? `${surname}у`
        : surname;
  return `${dativeGivenRu(given)} ${dativeSurname}`;
}

/** Цепочка «Вы → Игорь Шаталов → Анна Ветрова». */
export function chainNames(pick: ReferralPick): readonly string[] {
  return ['Вы', pick.via.fullName, ...(pick.target ? [pick.target.fullName] : [])];
}

/** «Где пересеклись»: как кандидат знает знакомого; служебные записи источника не показываем. */
export function crossedNote(path: ConnectionCirclePath, pick: ReferralPick): string | null {
  const relation = path.evidence[0]?.trim();
  if (!relation || NO_RELATION.has(relation)) return null;
  return `${pick.via.fullName}: ${relation.replace(/\.$/u, '')}.`;
}

/** Значение варианта в списке «Кому»: путь и вид просьбы. */
export function referralValue(pathId: string, kind: ReferralKind): string {
  return `${pathId}|${kind}`;
}
