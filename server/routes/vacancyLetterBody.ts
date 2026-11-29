import type { FastifyRequest } from 'fastify';
import { checkGeneratedTextFacts, type GeneratedTextFactCheck } from '../domain/generatedTextFactGate';
import { reviewLetterBody, type LetterGateSources } from '../domain/letterModelGate';
import {
  filterUsablePitchFacts,
  type PitchLanguage,
  type VacancyPitchInputFact,
} from '../domain/vacancyPitchService';
import type { LetterGender } from '../domain/coverLetterWriting';
import { letterSignatureName, letterTextLanguage } from '../domain/letterSignature';
import {
  COVER_LETTER_BUDGET_MS,
  hasLetterInput,
  withinTimeBudget,
  type CoverLetterWriteInput,
  type CoverLetterWriter,
} from '../providers/coverLetterWriter';

export interface LetterWritingRequest {
  readonly vacancy: {
    title: string;
    company?: string;
    location?: string;
    /** Полный текст вакансии, а не сводка кластера. */
    description?: string;
    responsibilities?: readonly string[];
    requiredSkills: readonly string[];
    recipient?: { name?: string; role?: string };
  };
  /** Весь мастер-профиль обычным текстом. */
  readonly profile: string;
  /** Факты с переведёнными формулировками: проверка знает и их. */
  readonly facts: readonly VacancyPitchInputFact[];
  /** Условия поиска: места и готовность к переезду, которые кандидат назвал сам. */
  readonly conditions?: readonly string[];
  /** Город из контактов профиля: только им письмо говорит, где кандидат живёт (B641). */
  readonly residence?: string;
  readonly language: PitchLanguage;
  /** Только когда кандидат выбрал язык сам. */
  readonly chosenLanguage?: PitchLanguage;
  /** По имени из профиля; если определить нельзя, род в письме не виден. */
  readonly gender?: LetterGender;
  /** Есть ли резюме для приложения: без него письмо не говорит, что резюме приложено. */
  readonly resumeAttached: boolean;
  readonly contextMs: number;
  /** Имя из профиля как есть: модель возвращает его на языке письма (B624). */
  readonly candidateName?: string;
  /** B639: место кандидата в компании вакансии или её группе (`letterCompanyLink`). */
  readonly companyLink?: string;
  /** B682: пожелание кандидата к другому варианту письма. */
  readonly wish?: string;
}

export interface WrittenLetterBody {
  readonly body?: string;
  readonly stage?: string;
  readonly factCheck?: GeneratedTextFactCheck;
  /** Язык готового текста, а не вакансии: по нему подпись и тема (B624). */
  readonly language?: PitchLanguage;
  /** Имя на языке письма от модели; только если это имя в письменности письма. */
  readonly senderName?: string;
  /** Модель спросили, письма нет. Пустой профиль — не отказ: спрашивать было не о чем. */
  readonly refused?: true;
}

/**
 * Раскладка времени письма на составляющие: сборка контекста (снимок
 * кандидата + разбор роли кампании) отдельно от ожидания провайдера. Только
 * числа и имя ступени — ни текста письма, ни фактов кандидата (C46).
 */
function logPitchTiming(entry: {
  readonly contextMs: number;
  readonly providerMs: number;
  readonly totalMs: number;
  readonly stage?: string;
}): void {
  console.info(JSON.stringify({ event: 'vacancy-pitch-timing', ...entry }));
}

function letterGateSources(request: LetterWritingRequest): LetterGateSources {
  const { vacancy, profile, facts, language, resumeAttached } = request;
  return {
    language,
    resumeAttached,
    conditions: request.conditions ?? [],
    ...(request.residence ? { residence: request.residence } : {}),
    ...(vacancy.location ? { vacancyLocation: vacancy.location } : {}),
    vacancyNames: [vacancy.title, vacancy.company, vacancy.recipient?.name, vacancy.recipient?.role].flatMap(
      (part) => (part ? [part] : []),
    ),
    candidate: [...profile.split('\n'), ...filterUsablePitchFacts(facts).map((fact) => fact.statement)],
    vacancy: [
      vacancy.title,
      vacancy.company,
      vacancy.location,
      vacancy.recipient?.name,
      vacancy.recipient?.role,
      vacancy.description,
      ...(vacancy.responsibilities ?? []),
      ...vacancy.requiredSkills,
    ].flatMap((part) => (part ? [part] : [])),
  };
}

/**
 * Язык письма: выбор кандидата, иначе английский для вакансии без кириллицы. 10.11 на проде GLM на
 * английские вакансии писала по-русски по русскому профилю (3 из 6). Русскую вакансию модель судит сама (B624).
 */
function writtenLanguage(letter: LetterWritingRequest): PitchLanguage | undefined {
  return letter.chosenLanguage ?? (letter.language === 'en' ? 'en' : undefined);
}

function writerInput(
  letter: LetterWritingRequest,
  review: (body: string) => readonly string[],
): CoverLetterWriteInput {
  const { vacancy, profile, gender, resumeAttached, candidateName, companyLink, wish } = letter;
  return {
    profile,
    vacancy: {
      title: vacancy.title,
      ...(vacancy.company ? { company: vacancy.company } : {}),
      ...(vacancy.location ? { location: vacancy.location } : {}),
      ...(vacancy.description ? { description: vacancy.description } : {}),
      ...(vacancy.responsibilities?.length ? { responsibilities: vacancy.responsibilities } : {}),
      requirements: vacancy.requiredSkills,
      ...(vacancy.recipient ? { recipient: vacancy.recipient } : {}),
    },
    ...(writtenLanguage(letter) ? { chosenLanguage: writtenLanguage(letter) } : {}),
    ...(gender ? { gender } : {}),
    ...(resumeAttached ? {} : { resumeAttached: false }),
    ...(candidateName?.trim() ? { candidateName: candidateName.trim() } : {}),
    ...(companyLink ? { companyLink } : {}),
    ...(wish ? { wish } : {}),
    review,
  };
}

/** Model writing is bounded. `refused` means the whole chain refused: the route answers with an error. */
export async function writeCoverLetterBody(
  writer: CoverLetterWriter | undefined,
  request: Pick<FastifyRequest, 'log'>,
  letter: LetterWritingRequest,
): Promise<WrittenLetterBody> {
  if (!writer) return {};
  const sources = letterGateSources(letter);
  const review = (body: string): string[] => reviewLetterBody(body, sources).map((violation) => violation.rule);
  const input = writerInput(letter, review);
  if (!hasLetterInput(input)) return {};
  const providerStart = Date.now();
  const outcome = await withinTimeBudget(
    writer.writeCoverLetter(input),
    COVER_LETTER_BUDGET_MS,
  );
  const providerMs = Date.now() - providerStart;
  if (outcome.failure) request.log.warn(outcome.failure, 'cover-letter-stage-failed');
  const stage = outcome.stage ?? outcome.failure?.stage;
  logPitchTiming({
    contextMs: letter.contextMs,
    providerMs,
    totalMs: letter.contextMs + providerMs,
    ...(stage ? { stage } : {}),
  });
  if (!outcome.body) return { refused: true };
  // A writer outside the queue answers here: nothing unchecked reaches the candidate.
  if (reviewLetterBody(outcome.body, sources).length > 0) return { refused: true };
  const factCheck = { ...checkGeneratedTextFacts(outcome.body, letter.facts), status: 'checked' as const };
  const language = letterTextLanguage(outcome.body);
  const senderName = letterSignatureName(outcome.senderName, language);
  return { body: outcome.body, stage: outcome.stage, factCheck, language, ...(senderName ? { senderName } : {}) };
}
