import type { VacancyFitRequirementAssessment } from '../../shared/vacancyFit';
import type { ResumeDraft, ResumeExperienceInput } from './resumeDraft';

/**
 * B800 (приёмка 29.11): у требования на карточке — одна строка «Место · коротко» по-русски, как
 * в макете v04o («Финтех Лаб · команда 9 человек»), а не английская цитата из резюме на 2–7 строк.
 * Место берётся из профиля по `factId`: место работы, проект, вуз. Коротко — русская цитата факта,
 * если она короткая, иначе должность по-русски. Тег навыка заменяется местом, где навык указан.
 * Строка, уже отданная одному требованию, другому не достаётся.
 */

const CYRILLIC = /\p{Script=Cyrillic}/u;
const LATIN = /\p{Script=Latin}/u;
const SHORT_MAX = 60;
const PROFILE = 'profile:';

interface Source {
  readonly place?: string;
  /** Должность или квалификация на языке профиля: идёт в строку только по-русски. */
  readonly title?: string;
  /** Цитата факта не о месте, а о кандидате (стаж, записи о себе): идёт в строку, если она русская и короткая. */
  readonly ownQuote: boolean;
}

export interface CitationInput {
  /** Порядок требований на карточке: строки раздаются по нему. */
  readonly requirementIds: readonly string[];
  readonly assessments: readonly VacancyFitRequirementAssessment[];
  readonly draft: ResumeDraft | undefined;
  /** Русские названия должностей и квалификаций (B734: словарь, затем модель). */
  readonly titles: ReadonlyMap<string, string>;
}

const employerOf = (item: ResumeExperienceInput): string | undefined =>
  item.employerRealName?.trim() || item.employer?.trim() || undefined;

const placeOf = (item: ResumeExperienceInput): Source => ({
  place: employerOf(item),
  title: item.title?.trim() || undefined,
  ownQuote: false,
});

function profileSource(
  draft: ResumeDraft,
  section: string,
  itemId: string,
  quote: string,
): Source | null {
  const experience = draft.experience.find((item) => item.id === itemId);
  if (section === 'experience') return experience ? placeOf(experience) : null;
  if (section === 'skill') {
    const name = quote.trim().toLocaleLowerCase();
    const owner = draft.experience.find((item) =>
      item.skills?.some((skill) => skill.trim().toLocaleLowerCase() === name),
    );
    return owner ? placeOf(owner) : null;
  }
  if (section === 'education') {
    const school = draft.education.find((item) => item.id === itemId);
    return school
      ? { place: school.institution, title: school.qualification, ownQuote: false }
      : null;
  }
  if (section === 'project') {
    const project = (draft.projects ?? []).find((item) => item.id === itemId);
    return project ? { place: project.employer ?? project.name, ownQuote: false } : null;
  }
  if (section === 'achievement') {
    const item = (draft.achievements ?? []).find((entry) => entry.id === itemId);
    return item ? { place: item.issuer, title: item.title, ownQuote: false } : null;
  }
  return { ownQuote: true };
}

/** Где в профиле записан факт: раздел резюме или запись о себе, привязанная к месту работы. */
function sourceOf(draft: ResumeDraft, factId: string, quote: string): Source | null {
  if (factId.startsWith(PROFILE)) {
    const [section = '', ...rest] = factId.slice(PROFILE.length).split(':');
    return profileSource(draft, section, rest.join(':'), quote);
  }
  const place = draft.experience.find(
    (item) => item.descriptionMemoryId === factId || item.bulletMemoryIds.includes(factId),
  );
  return place ? { ...placeOf(place), ownQuote: true } : { ownQuote: true };
}

/** Русская цитата не длиннее строки: первая её часть до «;» или конца предложения. */
function shortQuote(quote: string): string | undefined {
  if (!CYRILLIC.test(quote)) return undefined;
  const first =
    quote
      .split(/;\s|\.\s|\(/u)[0]
      ?.replace(/[.\s]+$/u, '')
      .trim() ?? '';
  return first.length > 0 && first.length <= SHORT_MAX ? first : undefined;
}

function russian(
  text: string | undefined,
  titles: ReadonlyMap<string, string>,
): string | undefined {
  if (!text) return undefined;
  const translated = titles.get(text) ?? text;
  return LATIN.test(translated) && !CYRILLIC.test(translated) ? undefined : translated;
}

function lineOf(
  source: Source,
  quote: string,
  titles: ReadonlyMap<string, string>,
): string | undefined {
  const short = (source.ownQuote ? shortQuote(quote) : undefined) ?? russian(source.title, titles);
  const parts = [source.place?.trim(), short].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/** requirementId → «Место · коротко»; требования без своей строки в ответ не входят. */
export function vacancyFitCitations(input: CitationInput): Readonly<Record<string, string>> {
  const { draft, titles } = input;
  if (!draft) return {};
  const byId = new Map(input.assessments.map((item) => [item.requirementId, item]));
  const used = new Set<string>();
  const lines: Record<string, string> = {};
  for (const id of input.requirementIds) {
    const candidates = (byId.get(id)?.evidence ?? []).flatMap(({ factId, quote }) => {
      const source = sourceOf(draft, factId, quote);
      const line = source ? lineOf(source, quote, titles) : undefined;
      return line ? [line] : [];
    });
    const line = candidates.find((text) => !used.has(text));
    if (!line) continue;
    used.add(line);
    lines[id] = line;
  }
  return lines;
}

/** Должности и квалификации процитированных мест не по-русски: их переводит B734. */
export function citationTitles(
  draft: ResumeDraft | undefined,
  assessments: readonly VacancyFitRequirementAssessment[],
): ReadonlySet<string> {
  if (!draft) return new Set();
  const titles = assessments.flatMap((item) =>
    item.evidence.flatMap(({ factId, quote }) => {
      const title = sourceOf(draft, factId, quote)?.title;
      return title && !CYRILLIC.test(title) ? [title] : [];
    }),
  );
  return new Set(titles);
}
