import { createHash } from 'node:crypto';
import { isJobTitle } from './jobTitleName';
import { pluralRu } from '../../shared/pluralRu';
import type {
  QuestionnaireAnswer,
  QuestionnaireQuestion,
  QuestionnaireSuggestion,
} from '../../shared/applicationQuestionnaire';
import {
  canonicalizeSkill,
  managementSkillMatcher,
} from '../connectors/managementSkillsDictionary';

const MAX_SKILLS = 6;
/** Длиннее — уже фраза требования, а не навык. */
const MAX_SKILL_LENGTH = 40;
const MONTHS_IN_YEAR = 12;
const YES_NO = ['Да', 'Нет'] as const;

function keyed(prefix: string, value: string): string {
  const digest = createHash('sha256').update(value.trim().toLocaleLowerCase()).digest('hex');
  return `${prefix}-${digest.slice(0, 16)}`;
}

const skillQuestionId = (skill: string): string => keyed('std-years', skill);

/** Страна вакансии — только когда место записано через запятую. */
function countryOf(location: string | undefined): string | null {
  const parts = (location ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 1 ? (parts.at(-1) ?? null) : null;
}

const text = (id: string, label: string): QuestionnaireQuestion => ({
  id,
  text: label,
  required: true,
  kind: 'text',
});
const choice = (id: string, label: string): QuestionnaireQuestion => ({
  ...text(id, label),
  kind: 'choice',
  options: YES_NO,
});

/** Вопросы, сохранённые до отсева должностей из навыков, их больше не показывают. */
export function withoutTitleQuestions(
  questions: readonly QuestionnaireQuestion[],
): readonly QuestionnaireQuestion[] {
  return questions.filter(({ id, text: label }) => {
    const skill = id.startsWith('std-years-') ? /: (.+)\?$/u.exec(label)?.[1] : undefined;
    return !skill || !isJobTitle(skill);
  });
}

function uniqueSkills(skills: readonly string[]): readonly string[] {
  const names = skills
    .map((skill) => skill.trim())
    .filter((skill) => skill && skill.length <= MAX_SKILL_LENGTH && !isJobTitle(skill));
  const seen = new Set<string>();
  return names
    .filter((skill) => {
      const key = skill.toLocaleLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_SKILLS);
}

/** Типовые вопросы формы, которую заранее прочитать нельзя: контакты, опыт, право на работу. */
export function standardQuestions(vacancy: {
  readonly vacancyId: string;
  readonly skills: readonly string[];
  readonly location?: string;
}): readonly QuestionnaireQuestion[] {
  const country = countryOf(vacancy.location);
  // Без страны ответ относится только к этой вакансии.
  const scope = country ?? vacancy.vacancyId;
  return [
    text('std-name', 'Полное имя'),
    text('std-email', 'Электронная почта'),
    text('std-phone', 'Телефон'),
    text('std-city', 'Город'),
    ...uniqueSkills(vacancy.skills).map((skill) =>
      text(skillQuestionId(skill), `Сколько лет опыта: ${skill}?`),
    ),
    choice(
      keyed('std-right', scope),
      country ? `Есть право на работу: ${country}?` : 'Есть право на работу в стране вакансии?',
    ),
    choice(
      keyed('std-visa', scope),
      country ? `Нужна рабочая виза: ${country}?` : 'Нужна рабочая виза в стране вакансии?',
    ),
    text('std-salary', 'Ожидаемая зарплата'),
    text('std-start', 'Когда можете выйти на работу?'),
  ];
}

export interface WorkplaceSkills {
  readonly startDate?: string;
  readonly endDate?: string;
  readonly current: boolean;
  readonly skills?: readonly string[];
  /** Должность и тексты места работы (описание, пункты): область видна и по ним. */
  readonly title?: string;
  readonly texts?: readonly string[];
  /** Сколько людей кандидат вёл на этом месте. */
  readonly teamSize?: number;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const TEAM_SKILL = 'Управление командой';
const SOURCE_EXPERIENCE = 'Из опыта в вашем профиле';

/** Месяцы от нулевого года: «2023-04» или «Apr 2023»; дата без месяца не годится — год пришлось бы додумать. */
function monthIndex(date: string | undefined): number | null {
  const value = (date ?? '').trim();
  const iso = /^(\d{4})-(\d{2})/u.exec(value);
  if (iso) return Number(iso[1]) * MONTHS_IN_YEAR + Number(iso[2]) - 1;
  const named = /^([a-z]{3})[a-z]*\.?\s+(\d{4})$/iu.exec(value);
  const month = named ? MONTHS.indexOf(named[1]!.toLowerCase()) : -1;
  return named && month >= 0 ? Number(named[2]) * MONTHS_IN_YEAR + month : null;
}

/** Место работы показывает навык: тот же навык или его синоним, область в должности и текстах, команда. */
function showsSkill(skill: string, place: WorkplaceSkills): boolean {
  const wanted = skill.trim().toLocaleLowerCase();
  const canonical = canonicalizeSkill(skill);
  const listed = (place.skills ?? []).some(
    (item) => item.trim().toLocaleLowerCase() === wanted || canonicalizeSkill(item) === canonical,
  );
  if (listed) return true;
  if (canonical === TEAM_SKILL && (place.teamSize ?? 0) > 0) return true;
  const matcher = managementSkillMatcher(skill) ?? namedSkill(skill);
  return matcher
    ? [place.title ?? '', ...(place.texts ?? [])].some((text) => matcher.test(text))
    : false;
}

/** Навык, названный словом в должности или текстах: «Kubernetes», «CI/CD»; не часть другого слова. */
function namedSkill(skill: string): RegExp | null {
  const name = skill.trim();
  if (name.length < 2) return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\/]/gu, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu');
}

/** Месяцы мест работы, отобранных проверкой; пересечения мест считаются один раз. */
function workedMonths(
  places: readonly WorkplaceSkills[],
  now: Date,
  counts: (place: WorkplaceSkills) => boolean,
): number {
  const today = now.getUTCFullYear() * MONTHS_IN_YEAR + now.getUTCMonth();
  const months = new Set<number>();
  for (const place of places) {
    if (!counts(place)) continue;
    const start = monthIndex(place.startDate);
    const end = place.current ? today : monthIndex(place.endDate);
    if (start === null || end === null) continue;
    for (let month = start; month <= end; month += 1) months.add(month);
  }
  return months.size;
}

function yearsOf(skill: string, places: readonly WorkplaceSkills[], now: Date): number {
  return Math.floor(
    workedMonths(places, now, (place) => showsSkill(skill, place)) / MONTHS_IN_YEAR,
  );
}

/** Общий стаж по всем местам работы с датами. */
export function careerYears(places: readonly WorkplaceSkills[], now: Date): number {
  return Math.floor(workedMonths(places, now, () => true) / MONTHS_IN_YEAR);
}

/**
 * B641: навык нигде в опыте не найден — ответа нет, кандидат отвечает сам;
 * в поле подсказка с общим стажем по роли.
 */
export function experienceYearHints(
  questions: readonly QuestionnaireQuestion[],
  places: readonly WorkplaceSkills[],
  now: Date,
): readonly QuestionnaireAnswer[] {
  const total = careerYears(places, now);
  if (total <= 0) return [];
  const text = `Общий стаж по роли: ${pluralRu(total, ['год', 'года', 'лет'])}`;
  return questions.flatMap((question) => {
    const skill = yearsSkill(question);
    const found = skill && !isJobTitle(skill) ? yearsOf(skill, places, now) > 0 : true;
    return found ? [] : [{ questionId: question.id, text }];
  });
}

/** Годы опыта — по местам работы, где навык или его область видны в профиле. */
export function skillYearAnswers(
  skills: readonly string[],
  places: readonly WorkplaceSkills[],
  now: Date,
): readonly QuestionnaireAnswer[] {
  return uniqueSkills(skills).flatMap((skill) => {
    const years = yearsOf(skill, places, now);
    return years > 0 ? [{ questionId: skillQuestionId(skill), text: String(years) }] : [];
  });
}

const YEARS_QUESTION = [
  /^Сколько лет опыта: (.+)\?$/u,
  /^How many years of (?:work )?experience do you (?:currently )?have (?:with|in|using) (.+?)\??$/iu,
];

/** Навык из вопроса о годах опыта: типового или со страницы LinkedIn. */
function yearsSkill(question: QuestionnaireQuestion): string | undefined {
  if (question.kind !== 'text') return undefined;
  const label = question.text.trim();
  for (const pattern of YEARS_QUESTION) {
    const skill = pattern.exec(label)?.[1]?.trim();
    if (skill) return skill;
  }
  return undefined;
}

/** B641: ответы на вопросы о годах опыта в уже сохранённой анкете; данных нет — ответа нет. */
export function experienceYearAnswers(
  questions: readonly QuestionnaireQuestion[],
  places: readonly WorkplaceSkills[],
  now: Date,
): readonly QuestionnaireSuggestion[] {
  return questions.flatMap((question) => {
    const skill = yearsSkill(question);
    const years = skill && !isJobTitle(skill) ? yearsOf(skill, places, now) : 0;
    return years > 0
      ? [{ questionId: question.id, text: String(years), source: SOURCE_EXPERIENCE }]
      : [];
  });
}

/**
 * Что уже известно по типовым вопросам: прошлый ответ кандидата на тот же вопрос, затем годы опыта.
 * Один раз отвеченное у другой вакансии второй раз не спрашивается.
 */
export function knownAnswers(
  questions: readonly QuestionnaireQuestion[],
  previous: readonly QuestionnaireAnswer[],
  years: readonly QuestionnaireAnswer[],
): readonly QuestionnaireAnswer[] {
  const byId = new Map(
    [...years, ...previous.filter((item) => item.text)].map((item) => [item.questionId, item]),
  );
  return questions.flatMap(({ id }) => {
    const answer = id.startsWith('std-') ? byId.get(id) : undefined;
    return answer ? [answer] : [];
  });
}
