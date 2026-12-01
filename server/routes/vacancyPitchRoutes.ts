import { namedEmployerOrNone, publicEmployerName } from '../../shared/privateEmployer';
import { residenceForVacancy, type ResidenceVacancy } from '../../shared/residenceForVacancy';
import { candidateGenderFromName } from '../../shared/candidateGender';
import { preferredApplySource } from '../../shared/hhVacancySource';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  detectVacancyLanguage,
  filterUsablePitchFacts,
  generateVacancyPitch,
} from '../domain/vacancyPitchService';
import { retryOnSqliteBusy } from '../data/sqliteBusyRetry';
import { writeCoverLetterBody, type WrittenLetterBody } from './vacancyLetterBody';
import { translateLetterFacts } from '../domain/letterFactTranslation';
import { letterFactsToTranslate, withTranslatedStatements } from '../domain/letterResults';
import type { RouteDeps } from './deps';
import { snapshotWithDescription } from './applicationVacancyText';
import { resolveRowVacancyCluster } from '../vacancies/poolVacancyCluster';
import { releaseTariffQuota, requireTariffQuota } from './tariffQuotaGuard';
import {
  attachApprovedResume,
  attachShownVersion,
  canReplaceResume,
  generalResumeOf,
  letterResumeState,
  prepareLetterResume,
  ResumeSnapshotError,
} from './letterApprovalResume';
import type { ResumeEditChoices } from '../../shared/resumeVacancyEdits';
import { appliesOnHh } from '../vacancies/applyOnHh';
import { prepareVacancyLang } from './resumeDefaultLang';
import { currentMaster, masterProjectionOf } from './resumeMaster';
import { latestLetterApproval, APPROVED_LETTER_PREFIX, handleReadLetterApproval } from './letterApprovalRead';
import { letterVacancyTexts, registerLetterDraftRoutes, type LetterDraftDeps } from './letterDraftRoutes';
import { SqliteLetterDraftRepository } from '../candidate/sqliteLetterDraftRepository';
import { letterFactMark, letterFactSource, type LetterFactMark } from '../domain/letterFreshness';
import { candidateCompanyKey } from '../domain/candidateCompanies';
import { wantedCompanyKeys } from '../domain/wantedCompanyOrder';
import {
  authenticateCandidate,
  csrfError,
  hasSafeMutationOrigin,
  sendError,
  withDeps,
} from './helpers';
import { SqliteResumeEditChoicesRepository } from '../candidate/sqliteResumeEditChoicesRepository';
import { refuseWhenSent } from './sentApplicationGuard';
import { registerResumeEditRoutes, type ResumeEditDeps } from './resumeEditRoutes';
import { DatabaseSync } from 'node:sqlite';
import { pitchRankingContext } from './pitchRankingContext';
import { letterEmployerNames, letterNotesToTranslate, letterProfileText } from '../domain/letterProfile';
import { latinEmployerNames, withLatinEmployerNames } from '../domain/letterLatinEmployers';
import { letterCompanyLink } from '../domain/letterCompanyLink';
import { EMPTY_RESUME_DRAFT } from '../domain/resumeDraft';
import { checkPitchOutputFacts } from '../domain/generatedTextFactGate';
import { registerManualApplyRoutes, type ManualApplyService, type QueuedLetterWriter } from './manualApplyRoutes';
import type { VacancyCluster } from '../domain/unifiedVacancy';
import { vacancyDescriptionHash } from '../domain/vacancyRequirements';
import { labelVacancyRequirement } from '../domain/vacancyRequirementLabel';

type LetterDeps = ResumeEditDeps & LetterDraftDeps;

const vacancyPitchInputSchema = z
  .object({
    tone: z.enum(['executive', 'confident', 'technical']).optional(),
    /** Overrides language auto-detected from the vacancy's own text (B266). */
    language: z.enum(['en', 'ru']).optional(),
    /** Saved, candidate-owned cover letter for an application card (B251). */
    applicationId: z.string().trim().min(1).max(200).optional(),
    recipient: z
      .object({
        name: z.string().trim().min(1).max(200).optional(),
        role: z.string().trim().max(200).optional(),
      })
      .optional(),
    vacancy: z
      .object({
        title: z.string().trim().min(1).optional(),
        company: z.string().trim().optional(),
        description: z.string().optional(),
        requiredSkills: z.array(z.string()).optional(),
        responsibilities: z.array(z.string()).optional(),
        location: z.string().optional(),
        isRemote: z.boolean().optional(),
      })
      .optional(),
  })
  .optional();
const approvedLetterSnapshotSchema = z.object({
  circle: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  language: z.enum(['en', 'ru']),
  tone: z.enum(['executive', 'confident', 'technical']),
  recipient: z.object({
    id: z.string().trim().min(1).max(200).optional(),
    name: z.string().trim().min(1).max(200).optional(),
    role: z.string().trim().max(200).optional(),
    company: z.string().trim().max(200).optional(),
  }).optional(),
  subject: z.string().trim().max(300).optional(),
  body: z.string().trim().min(1).max(12000),
  usedEvidenceIds: z.array(z.string().trim().min(1).max(200)).max(200),
  includedWorkplaceIds: z.array(z.string().trim().min(1).max(200)).max(100),
  /** С каким признаком резюме написан черновик: не совпал с текущим — письмо готовится заново. */
  resumeAvailable: z.boolean().optional(),
  /** Снимок не создался, и кандидат выбрал своё общее резюме. */
  generalResumeId: z.string().trim().min(1).max(200).optional(),
  /** B711: какой вариант письма одобрен — экран вернётся к нему. */
  variantId: z.string().trim().min(1).max(200).optional(),
  /** Профиль, по которому готовили черновик: он изменился и опроверг число письма — одобрения нет. */
  profileHash: z.string().max(64).optional(),
});

/** Перевод результатов идёт до письма: модель цитирует и проверка сверяет один и тот же текст. */
const LETTER_TRANSLATION_BUDGET_MS = 5_000;

/** B422: письмо знает, что кандидат отметил компанию «Хочу в эту компанию». */
function isWantedCompany(deps: RouteDeps, candidateId: string, company: string | undefined): boolean {
  if (!company) return false;
  return wantedCompanyKeys(deps.candidateCompanyWantsRepo, candidateId).has(candidateCompanyKey(company));
}

export function resolvePitchVacancy(
  body: z.infer<typeof vacancyPitchInputSchema>,
  vacancyId: string,
  storedCluster: ReturnType<RouteDeps['multiSourceEngine']['getActiveCluster']>,
  poolVacancy: ReturnType<NonNullable<RouteDeps['multiSourceEngine']['getVacancy']>> | undefined,
) {
  // B778 (прод 23.11): строка подборки `cluster-<запись>` по ключу `member` находит сохранённый кластер,
  // склеенный вокруг другого основателя (Arootah → Himalayas «Fractional CAO»). Его название и требования
  // не берём: кластер годится, только если он и есть выбранная вакансия.
  const cluster = storedCluster?.id === vacancyId ? storedCluster : undefined;
  return {
    id: vacancyId,
    title: body?.vacancy?.title ?? cluster?.canonicalTitle ?? poolVacancy?.title,
    // B815: ФИО частного работодателя в письмо не идёт — ни из клиента, ни из пула.
    company: namedEmployerOrNone(
      body?.vacancy?.company ?? cluster?.canonicalCompany ?? poolVacancy?.company,
      cluster?.employerIsPerson ?? poolVacancy?.employerIsPerson,
    ),
    description:
      body?.vacancy?.description ?? cluster?.descriptionSummary ?? poolVacancy?.description,
    // Письмо модели пишется по полному тексту из пула: экран письма присылает в description сводку (B601).
    fullDescription:
      poolVacancy?.fullDescription ?? poolVacancy?.description ?? body?.vacancy?.description ?? cluster?.descriptionSummary,
    requiredSkills:
      body?.vacancy?.requiredSkills ?? cluster?.skills ?? poolVacancy?.requiredSkills ?? [],
    responsibilities: body?.vacancy?.responsibilities ?? poolVacancy?.responsibilities ?? [],
    location: body?.vacancy?.location ?? cluster?.canonicalLocation ?? poolVacancy?.location,
    isRemote: body?.vacancy?.isRemote ?? cluster?.isRemote ?? poolVacancy?.isRemote ?? false,
    recipient: body?.recipient,
  };
}

/** B641: город проживания в письме допустим, только если вакансия в этом же городе. */
function residenceInput(location: string | undefined, vacancy: ResidenceVacancy): { readonly residence?: string } {
  const residence = residenceForVacancy(location, vacancy);
  return residence ? { residence } : {};
}

function vacancyNotFoundResponse(
  reply: FastifyReply,
  request: FastifyRequest,
  multiSourceEngine: RouteDeps['multiSourceEngine'],
  vacancyId: string,
) {
  if (multiSourceEngine.isKnownVacancyGone(vacancyId)) {
    return sendError(
      reply,
      request,
      410,
      'vacancy_gone',
      'Вакансия снята или обновилась — обновите список.',
      false,
    );
  }
  return sendError(reply, request, 404, 'vacancy_not_found', 'Вакансия не найдена.', false);
}

/** Места работы профиля для письма; доказательства — только годные для письма факты. */
function letterWorkplaces(
  snapshot: ReturnType<RouteDeps['candidateStore']['getSnapshot']>,
  usableEvidenceIds: ReadonlySet<string>,
) {
  return (snapshot.resume?.draft.experience ?? []).map((workplace) => ({
    id: workplace.id,
    employer: workplace.employer ?? null,
    title: workplace.title ?? null,
    startDate: workplace.startDate ?? null,
    endDate: workplace.endDate ?? null,
    current: workplace.current,
    recordId: workplace.chronologyMemoryId ?? null,
    evidenceIds: [workplace.chronologyMemoryId, ...workplace.bulletMemoryIds].filter((id) => usableEvidenceIds.has(id)),
  }));
}

/** Места и переезд из условий поиска и резюме: только их письмо может назвать. */
function letterConditions(
  deps: RouteDeps,
  candidateId: string,
  relocation: string | undefined,
): string[] {
  const profile = deps.candidateStore.decisionProfileRepo?.get(candidateId);
  return [
    ...(profile?.searchLocations ?? []),
    ...(profile?.workFormats?.includes('relocation') ? ['Релокация'] : []),
    ...(relocation ? [relocation] : []),
  ];
}

/** Всё, что письму нужно из базы; занятая база здесь не доходит до вызова модели. */
function readLetterContext(
  deps: RouteDeps,
  candidateId: string,
  body: z.infer<typeof vacancyPitchInputSchema>,
  vacancy: ReturnType<typeof resolvePitchVacancy> & { title: string },
) {
  const contextStart = Date.now();
  const rankingContext = pitchRankingContext(deps.candidateStore, deps.titleParseStore, candidateId, vacancy.title);
  const snapshot = deps.candidateStore.getSnapshot(candidateId);
  const allFacts = snapshot.memory ?? [];
  const draft = snapshot.resume?.draft ?? EMPTY_RESUME_DRAFT;
  const withheldEvidenceIds = new Set(
    allFacts.filter((fact) => fact.sensitive === true).map((fact) => fact.id),
  );
  const usableEvidenceIds = new Set(filterUsablePitchFacts(allFacts).map((fact) => fact.id));
  const candidateWorkplaces = letterWorkplaces(snapshot, usableEvidenceIds);
  // B618: кандидат места работы не выбирает; модель получает весь мастер-профиль.
  const workplaces = candidateWorkplaces.filter((place) => place.evidenceIds.length > 0);
  return {
    rankingContext,
    candidateName: snapshot.resume?.draft?.candidate?.fullName,
    profileHash: letterFactSource(snapshot).profileHash,
    resume: letterResumeState(deps, candidateId, masterProjectionOf(snapshot).master),
    facts: allFacts,
    conditions: letterConditions(deps, candidateId, draft.additional?.relocation),
    candidateWorkplaces,
    workplaces,
    draft,
    withheldEvidenceIds,
    profile: letterProfileText({ draft, facts: allFacts, withheldEvidenceIds }),
    targetCompany: isWantedCompany(deps, candidateId, vacancy.company),
    tone: body?.tone ?? 'executive',
    language: body?.language ?? detectVacancyLanguage(vacancy),
    contextMs: Date.now() - contextStart,
  } as const;
}

/** B624: подпись, тема и поле языка идут по языку текста модели, а не по вакансии. */
function letterPitch(
  context: Awaited<ReturnType<typeof readLetterContext>>,
  vacancy: ReturnType<typeof resolvePitchVacancy> & { title: string },
  body: z.infer<typeof vacancyPitchInputSchema>,
  written: WrittenLetterBody,
  translations: Parameters<typeof generateVacancyPitch>[0]['translations'],
) {
  const { rankingContext, candidateName, facts, workplaces, targetCompany, tone, language } = context;
  return generateVacancyPitch({
    vacancy,
    candidateName,
    ...(written.senderName ? { letterName: written.senderName } : {}),
    facts,
    tone,
    ...(rankingContext ? { rankingContext } : {}),
    language: written.language ?? language,
    ...(body?.recipient ? { recipient: body.recipient } : {}),
    ...(targetCompany ? { targetCompany: true } : {}),
    workplaces,
    translations,
  });
}

/**
 * Английскому письму переводятся пункты мест работы и, отдельным вызовом рядом, уточнения кандидата (B639):
 * второй вызов не задерживает первый, а профиль собирается заново только если перевод уточнений пришёл.
 */
/** B639: работа кандидата в компании вакансии или её группе идёт во вводный абзац. */
function companyLinkInput(
  context: Awaited<ReturnType<typeof readLetterContext>>,
  company: string | undefined,
): { companyLink?: string } {
  const link = letterCompanyLink(company, letterEmployerNames(context.draft, context.facts));
  return link ? { companyLink: link } : {};
}

async function translatedLetterInput(
  deps: RouteDeps,
  context: Awaited<ReturnType<typeof readLetterContext>>,
) {
  const { facts, workplaces, language, draft, withheldEvidenceIds } = context;
  const toTranslate = letterFactsToTranslate(facts, workplaces, language);
  const notesToTranslate = letterNotesToTranslate(draft, facts, language);
  const [translations, noteTranslations] = await Promise.all([
    translateLetterFacts(deps.experienceFactRewriter, toTranslate, LETTER_TRANSLATION_BUDGET_MS),
    translateLetterFacts(
      deps.experienceFactRewriter,
      notesToTranslate,
      LETTER_TRANSLATION_BUDGET_MS,
    ),
  ]);
  const translatedFacts = withTranslatedStatements(facts, translations);
  const letterFacts = withTranslatedStatements(translatedFacts, noteTranslations);
  const profile =
    noteTranslations.size > 0
      ? letterProfileText({ draft, facts: letterFacts, withheldEvidenceIds })
      : context.profile;
  return {
    toTranslate,
    translations,
    translatedFacts,
    profile: language === 'en' ? latinProfile(profile, context, letterFacts) : profile,
  };
}

/** B640: в английском письме названия работодателей латиницей — из уточнений или транслитерацией. */
function latinProfile(
  profile: string,
  context: Awaited<ReturnType<typeof readLetterContext>>,
  facts: readonly { readonly statement: string }[],
): string {
  const names = latinEmployerNames(
    letterEmployerNames(context.draft, context.facts),
    facts.map((fact) => fact.statement),
  );
  return withLatinEmployerNames(profile, names);
}

export async function writeVacancyPitch(
  deps: RouteDeps,
  request: Pick<FastifyRequest, 'log'>,
  candidateId: string,
  body: z.infer<typeof vacancyPitchInputSchema>,
  vacancy: ReturnType<typeof resolvePitchVacancy> & { title: string },
  /** B682: пожелание кандидата к другому варианту письма. */
  wish?: string,
) {
  const context = await retryOnSqliteBusy(() =>
    readLetterContext(deps, candidateId, body, vacancy),
  );
  const { candidateName, candidateWorkplaces, language, contextMs, resume, profileHash } = context;
  const { toTranslate, translations, translatedFacts, profile } = await translatedLetterInput(
    deps,
    context,
  );
  const gender = candidateGenderFromName(candidateName);
  const written = await writeCoverLetterBody(deps.coverLetterWriter, request, {
    vacancy: { ...vacancy, description: vacancy.fullDescription },
    profile,
    facts: translatedFacts,
    conditions: context.conditions,
    ...residenceInput(context.draft.candidate?.contact?.location, vacancy),
    language,
    ...(gender ? { gender } : {}),
    ...(body?.language ? { chosenLanguage: body.language } : {}),
    resumeAttached: resume.available, contextMs,
    ...(candidateName ? { candidateName } : {}),
    ...companyLinkInput(context, vacancy.company),
    ...(wish ? { wish } : {}),
  });
  if (translations.size < toTranslate.length) {
    request.log.warn({ wanted: toTranslate.length, translated: translations.size }, 'letter-result-translation-incomplete');
  }
  const pitch = letterPitch(context, vacancy, body, written, translations);
  const atsCoverLetter = written.body ?? pitch.atsCoverLetter;
  const templateChecks = checkPitchOutputFacts(pitch, atsCoverLetter, translatedFacts);
  // The letter screen shows emailPitch.body: the model letter has to be there, not only in the ATS field.
  return written.body && written.factCheck
    ? {
        pitch: { ...pitch, emailPitch: { ...pitch.emailPitch, body: written.body } },
        written,
        atsCoverLetter,
        candidateWorkplaces,
        resume,
        profileHash,
        outputFactChecks: { ...templateChecks, emailBody: written.factCheck, atsCoverLetter: written.factCheck },
      }
    : { pitch, written, atsCoverLetter, candidateWorkplaces, resume, profileHash, outputFactChecks: templateChecks };
}

function saveGeneratedCoverLetter(
  candidateStore: RouteDeps['candidateStore'],
  candidateId: string,
  applicationId: string,
  content: string,
): void {
  candidateStore.saveDocumentAndLinkApplicationMaterial(
    candidateId,
    applicationId,
    'cover_letter',
    {
      kind: 'cover_letter',
      source: 'generated',
      fileName: 'cover-letter.txt',
      mimeType: 'text/plain',
      contentBase64: Buffer.from(content, 'utf8').toString('base64'),
      parseStatus: 'not_applicable',
    },
  );
}

/** Вход и отклик кандидата. Ничего не копит, можно повторить. Отказ уже отправлен, когда `undefined`. */
function readPitchAccess(deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) {
  const { authService, candidateStore, config } = deps;
  const candidate = authenticateCandidate(request, reply, candidateStore, authService, config);
  if (!candidate) return undefined;
  const body = vacancyPitchInputSchema.parse(request.body ?? {});
  if (body?.applicationId && !candidateStore.getApplication(candidate.id, body.applicationId)) {
    sendError(reply, request, 404, 'application_not_found', 'Отклик не найден.', false);
    return undefined;
  }
  return { candidateId: candidate.id, body };
}

/** Вакансия и квота. Единица квоты на вакансию считается один раз, поэтому шаг можно повторить. */
function reservePitchVacancy(
  deps: RouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  access: NonNullable<ReturnType<typeof readPitchAccess>>,
  loaded: Awaited<ReturnType<RouteDeps['multiSourceEngine']['loadVacancyDescription']>>,
) {
  const { multiSourceEngine } = deps;
  const vacancyId = (request.params as { id: string }).id;
  const cluster = multiSourceEngine.getActiveCluster(vacancyId);
  const poolVacancy = loaded.vacancy ?? multiSourceEngine.getVacancy?.(pitchSourceId(vacancyId));
  const vacancy = resolvePitchVacancy(access.body, vacancyId, cluster, poolVacancy);
  if (!vacancy.title) {
    vacancyNotFoundResponse(reply, request, multiSourceEngine, vacancyId);
    return undefined;
  }
  // B579: письмо к вакансии — единица квоты откликов; повтор к той же вакансии бесплатен.
  if (!requireTariffQuota(deps, request, reply, access.candidateId, 'applications', vacancyId)) return undefined;
  const requiredSkills = vacancy.requiredSkills.length > 0 ? vacancy.requiredSkills
    : readFreshPitchSkills(deps.vacancyMechanics?.requirements, cluster, vacancyId,
      poolVacancy?.fullDescription ?? poolVacancy?.description);
  return { ...vacancy, requiredSkills, title: vacancy.title };
}

const PITCH_FACTS_LIVENESS_MS = 24 * 60 * 60_000;

export function readFreshPitchSkills(
  store: Pick<NonNullable<RouteDeps['vacancyMechanics']>['requirements'], 'getLatest'> | undefined,
  cluster: VacancyCluster | null | undefined,
  vacancyId: string,
  description: string | undefined,
  now = Date.now(),
): string[] {
  const seen = Date.parse(cluster?.lastSeenAt ?? '');
  if (!store || cluster?.id !== vacancyId || cluster.status !== 'active' ||
      cluster.deadLink || cluster.linkStatus === 'gone' || cluster.linkStatus === 'unknown' ||
      !description?.trim() || !Number.isFinite(seen) || seen > now || now - seen >= PITCH_FACTS_LIVENESS_MS) return [];
  const cached = store.getLatest(vacancyId, vacancyDescriptionHash(description));
  if (cached?.method !== 'model' || cached.fallbackStatus) return [];
  const skills = cached.requirements.map(labelVacancyRequirement).flatMap((item) =>
    item.skill && item.label ? [item.label.trim()] : []);
  return [...new Set(skills.filter(Boolean))];
}

export function pitchSourceId(vacancyId: string): string {
  return vacancyId.startsWith('cluster-') ? vacancyId.slice('cluster-'.length) : vacancyId;
}

/**
 * Занятая база на мгновение не доходит до кандидата (G3c, 03.11). Текст вакансии может идти по
 * сети, поэтому он читается один раз, вне повторов: повтор не запрашивает hh.ru второй раз.
 */
async function prepareVacancyPitch(
  deps: RouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  access: NonNullable<ReturnType<typeof readPitchAccess>>,
) {
  const vacancyId = (request.params as { id: string }).id;
  const loaded = await deps.multiSourceEngine.loadVacancyDescription(pitchSourceId(vacancyId));
  const vacancy = await retryOnSqliteBusy(() => reservePitchVacancy(deps, request, reply, access, loaded));
  return vacancy ? { ...access, vacancy } : undefined;
}

/**
 * Примечание под письмом (G3 L2, макет 9). Проверка фактов остаётся внутренней (B623, правило владельца
 * «без технических подсказок без действия»): выдумки отклоняет гейт цепочки, кандидат не видит ни подписи
 * «написала модель», ни списка «сверьте с профилем N утверждений». Под шаблонным текстом остаётся только
 * примечание о нехватке фактов: к нему на экране есть действие «Собрать факты с консультантом».
 */
export function letterNotices(
  result: Pick<Awaited<ReturnType<typeof writeVacancyPitch>>, 'pitch' | 'written'>,
): string[] {
  return result.written.body ? [] : result.pitch.notices.slice(0, 1);
}

type PitchResult = Awaited<ReturnType<typeof writeVacancyPitch>>;

/** Ответ экрану письма. */
function pitchData(result: PitchResult) {
  return {
    ...result.pitch,
    atsCoverLetter: result.atsCoverLetter,
    candidateWorkplaces: result.candidateWorkplaces,
    resumeAvailable: result.resume.available,
    resumeKind: result.resume.kind,
    profileHash: result.profileHash,
    outputFactChecks: result.outputFactChecks,
    ...(result.written.factCheck ? { factCheck: result.written.factCheck } : {}),
    notices: letterNotices(result),
    bodySource: result.written.body ? ('model' as const) : ('template' as const),
    ...(result.written.body && result.written.stage ? { stage: result.written.stage } : {}),
  };
}

/** Письмо отклика из очереди «отправить вручную» (B787): первое письмо к вакансии, без экрана. */
const writeQueuedLetter: QueuedLetterWriter = async (deps, request, candidateId, vacancyId) => {
  const loaded = await deps.multiSourceEngine.loadVacancyDescription(pitchSourceId(vacancyId));
  const cluster = deps.multiSourceEngine.getActiveCluster(vacancyId);
  const poolVacancy = loaded.vacancy ?? deps.multiSourceEngine.getVacancy?.(pitchSourceId(vacancyId));
  const vacancy = resolvePitchVacancy({}, vacancyId, cluster, poolVacancy);
  if (!vacancy.title) return null;
  const requiredSkills = vacancy.requiredSkills.length > 0 ? vacancy.requiredSkills
    : readFreshPitchSkills(deps.vacancyMechanics?.requirements, cluster, vacancyId,
      poolVacancy?.fullDescription ?? poolVacancy?.description);
  const result = await writeVacancyPitch(deps, request, candidateId, {}, { ...vacancy, requiredSkills, title: vacancy.title });
  if (result.written.refused) return null;
  return { text: result.pitch.emailPitch.body, pitch: pitchData(result) };
};

/** Тон экрана письма по умолчанию: только такое письмо собирается в очереди заранее. */
const DEFAULT_LETTER_TONE = 'executive';

type PitchDeps = RouteDeps & { readonly manualApply: ManualApplyService };

/** Письмо, уже собранное для очереди: второй раз модель не зовём. */
async function queuedPitch(deps: PitchDeps, request: FastifyRequest, access: NonNullable<ReturnType<typeof readPitchAccess>>) {
  const { body, candidateId } = access;
  if (body?.language || body?.recipient || body?.applicationId || body?.vacancy) return null;
  if ((body?.tone ?? DEFAULT_LETTER_TONE) !== DEFAULT_LETTER_TONE) return null;
  return deps.manualApply.preparedPitch(candidateId, (request.params as { id: string }).id);
}

const handleGenerateVacancyPitch = async (deps: PitchDeps, request: FastifyRequest, reply: FastifyReply) => {
  if (!hasSafeMutationOrigin(request, deps.config)) return csrfError(request, reply);
  const access = await retryOnSqliteBusy(() => readPitchAccess(deps, request, reply));
  if (!access) return undefined;
  // Письмо знакомому и письмо самого отклика пишутся и после отправки.
  if (!access.body?.recipient && !access.body?.applicationId) {
    const vacancyId = (request.params as { id: string }).id;
    if (await retryOnSqliteBusy(() => refuseWhenSent(deps, request, reply, access.candidateId, vacancyId))) return undefined;
  }
  const queued = await queuedPitch(deps, request, access);
  if (queued) return { data: queued, meta: { requestId: request.id } };
  const prepared = await prepareVacancyPitch(deps, request, reply, access);
  if (!prepared) return undefined;
  const { candidateId, body, vacancy } = prepared;
  const result = await writeVacancyPitch(deps, request, candidateId, body, vacancy);
  // Вся цепочка отказала: шаблон не подменяет письмо (решение владельца, 06.11), единица квоты возвращается.
  if (result.written.refused) {
    await retryOnSqliteBusy(() => releaseTariffQuota(deps, candidateId, 'applications', vacancy.id));
    return sendError(reply, request, 503, 'letter_generation_failed', LETTER_GENERATION_FAILED, true);
  }
  const { applicationId } = body ?? {};
  if (applicationId) {
    await retryOnSqliteBusy(() =>
      saveGeneratedCoverLetter(deps.candidateStore, candidateId, applicationId, result.atsCoverLetter));
  }
  return { data: pitchData(result), meta: { requestId: request.id } };
};

const LETTER_GENERATION_FAILED = 'Не удалось подготовить письмо. Попробуйте ещё раз.';

function invalidLetterSnapshot(reply: FastifyReply, request: FastifyRequest) {
  return sendError(reply, request, 400, 'invalid_letter_snapshot', 'Проверьте текст письма и повторите одобрение.', false);
}

function changedLetterEvidence(reply: FastifyReply, request: FastifyRequest) {
  return sendError(reply, request, 400, 'letter_evidence_changed', 'Факты письма изменились. Подготовьте письмо ещё раз.', false);
}

const RESUME_SNAPSHOT_FAILED = 'Не удалось подготовить резюме. Подготовьте его, чтобы одобрить письмо.';

function resumeSnapshotFailed(deps: RouteDeps, reply: FastifyReply, request: FastifyRequest, candidateId: string, error: ResumeSnapshotError) {
  request.log.error({ err: error.cause }, 'letter-resume-snapshot-failed');
  const generalResume = generalResumeOf(deps, candidateId);
  return sendError(reply, request, 503, 'resume_snapshot_failed', RESUME_SNAPSHOT_FAILED, true, undefined, { generalResume });
}

function changedLetterResume(reply: FastifyReply, request: FastifyRequest) {
  return sendError(reply, request, 409, 'letter_resume_changed', 'Резюме в профиле изменилось. Письмо подготовлено заново: проверьте его и одобрите.', false);
}

function changedShownResume(reply: FastifyReply, request: FastifyRequest) {
  return sendError(reply, request, 409, 'letter_resume_changed', 'К отклику приложено другое резюме. Откройте шаг «Резюме» ещё раз.', false);
}

function changedLetterFacts(reply: FastifyReply, request: FastifyRequest) {
  return sendError(reply, request, 409, 'letter_facts_changed', 'Факты профиля изменились. Письмо подготовлено заново: проверьте его и одобрите.', false);
}

/** Отклик с одобренным письмом, у которого версию резюме ещё можно заменить. */
function replaceableApplication(deps: RouteDeps, candidateId: string, vacancyId: string): string | null {
  const source = letterFactSource(deps.candidateStore.getSnapshot(candidateId));
  const approval = latestLetterApproval(deps, candidateId, vacancyId, source);
  return approval?.resume?.kind === 'targeted' && canReplaceResume(deps, candidateId, approval.applicationId)
    ? approval.applicationId
    : null;
}

const shownResumeSchema = z.object({ versionId: z.uuid() });

/** «Одобрить резюме» после одобрения письма: к отклику прикладывается показанная версия (B785). */
const handleAttachLetterResume = async (deps: LetterDeps, request: FastifyRequest, reply: FastifyReply) => {
  const { authService, candidateStore, config, multiSourceEngine } = deps;
  if (!hasSafeMutationOrigin(request, config)) return csrfError(request, reply);
  const candidate = authenticateCandidate(request, reply, candidateStore, authService, config);
  if (!candidate) return undefined;
  const vacancyId = (request.params as { id: string }).id;
  const parsed = shownResumeSchema.safeParse(request.body);
  if (!parsed.success) return invalidLetterSnapshot(reply, request);
  const cluster = resolveRowVacancyCluster(multiSourceEngine, vacancyId);
  if (!cluster) return vacancyNotFoundResponse(reply, request, multiSourceEngine, vacancyId);
  if (refuseWhenSent(deps, request, reply, candidate.id, vacancyId)) return undefined;
  const resume = candidateStore.transaction(() => {
    const applicationId = replaceableApplication(deps, candidate.id, vacancyId);
    return applicationId ? attachShownVersion(deps, candidate.id, applicationId, cluster, parsed.data.versionId) : null;
  });
  return resume ? { data: { resume }, meta: { requestId: request.id } } : changedShownResume(reply, request);
};

/** «Подготовить резюме»: повторяет снимок резюме под вакансию до одобрения, письмо не трогает. */
const handlePrepareLetterResume = async (deps: ResumeEditDeps, request: FastifyRequest, reply: FastifyReply) => {
  const { authService, candidateStore, config, multiSourceEngine } = deps;
  if (!hasSafeMutationOrigin(request, config)) return csrfError(request, reply);
  const candidate = authenticateCandidate(request, reply, candidateStore, authService, config);
  if (!candidate) return undefined;
  const vacancyId = (request.params as { id: string }).id;
  const cluster = resolveRowVacancyCluster(multiSourceEngine, vacancyId);
  if (!cluster) return vacancyNotFoundResponse(reply, request, multiSourceEngine, vacancyId);
  try {
    if (appliesOnHh(deps, candidate.id, vacancyId, cluster)) {
      const state = letterResumeState(deps, candidate.id, currentMaster(deps, candidate.id).document);
      return { data: { resumeAvailable: state.available, resumeKind: state.kind, ready: false, versionId: null }, meta: { requestId: request.id } };
    }
    const state = prepareLetterResume(deps, candidate.id, cluster, await prepareVacancyLang(deps, candidate.id, cluster));
    return { data: { resumeAvailable: state.available, resumeKind: state.kind, ready: state.available, versionId: state.versionId, replaceable: replaceableApplication(deps, candidate.id, vacancyId) !== null }, meta: { requestId: request.id } };
  } catch (error) {
    if (error instanceof ResumeSnapshotError) return resumeSnapshotFailed(deps, reply, request, candidate.id, error);
    throw error;
  }
};

const handleApproveVacancyLetter = async (deps: LetterDeps, request: FastifyRequest, reply: FastifyReply) => {
  const { authService, candidateStore, config, multiSourceEngine } = deps;
  if (!hasSafeMutationOrigin(request, config)) return csrfError(request, reply);
  const candidate = authenticateCandidate(request, reply, candidateStore, authService, config);
  if (!candidate) return undefined;
  const vacancyId = (request.params as { id: string }).id;
  const parsed = approvedLetterSnapshotSchema.safeParse(request.body);
  if (!parsed.success) return invalidLetterSnapshot(reply, request);
  const cluster = resolveRowVacancyCluster(multiSourceEngine, vacancyId);
  if (!cluster) return vacancyNotFoundResponse(reply, request, multiSourceEngine, vacancyId);
  if (!parsed.data.recipient && refuseWhenSent(deps, request, reply, candidate.id, vacancyId)) return undefined;
  const profile = candidateStore.getSnapshot(candidate.id);
  const evidenceIds = new Set(filterUsablePitchFacts(profile.memory).map((fact) => fact.id));
  if (parsed.data.usedEvidenceIds.some((id) => !evidenceIds.has(id))) {
    return changedLetterEvidence(reply, request);
  }
  const resumeNow = letterResumeState(deps, candidate.id, currentMaster(deps, candidate.id).document);
  if (parsed.data.resumeAvailable !== undefined && parsed.data.resumeAvailable !== resumeNow.available) {
    return changedLetterResume(reply, request);
  }
  const source = letterFactSource(profile);
  const { body, profileHash } = parsed.data;
  const factMark = letterFactMark(source, body, letterVacancyTexts(deps, vacancyId));
  if (profileHash && profileHash !== source.profileHash && factMark.ownNumbers.length > 0) {
    return changedLetterFacts(reply, request);
  }
  const onHh = appliesOnHh(deps, candidate.id, vacancyId, cluster);
  const choices = onHh ? null : await prepareVacancyLang(deps, candidate.id, cluster);
  const approvedAt = new Date().toISOString();
  let stored: ReturnType<typeof persistApprovedLetterSnapshot>;
  try {
    stored = persistApprovedLetterSnapshot(deps, candidate.id, vacancyId, cluster, parsed.data, approvedAt, factMark, choices);
  } catch (error) {
    if (error instanceof ResumeSnapshotError) return resumeSnapshotFailed(deps, reply, request, candidate.id, error);
    throw error;
  }
  // Одобренный текст и есть черновик: правка больше не нужна.
  deps.letterDrafts.remove(candidate.id, vacancyId);
  return {
    data: {
      applicationId: stored.application.id,
      documentId: stored.document.id,
      approvedAt,
      status: 'approved',
      sent: false,
      resume: stored.resume,
    },
    meta: { requestId: request.id },
  };
};

function letterVacancySnapshot(deps: RouteDeps, vacancyId: string, cluster: VacancyCluster) {
  const route = preferredApplySource(cluster);
  return snapshotWithDescription(deps.multiSourceEngine, vacancyId, {
    title: cluster.canonicalTitle,
    company: publicEmployerName(cluster.canonicalCompany, cluster.employerIsPerson),
    url: route.url,
    source: route.source ?? cluster.sources[0]?.sourceType ?? 'Источник не указан',
  });
}

function persistApprovedLetterSnapshot(
  deps: LetterDeps,
  candidateId: string,
  vacancyId: string,
  cluster: NonNullable<ReturnType<RouteDeps['multiSourceEngine']['getActiveCluster']>>,
  input: z.infer<typeof approvedLetterSnapshotSchema>,
  approvedAt: string,
  factMark: LetterFactMark,
  /** `null` — отклик уходит на hh.ru резюме hh.ru, своё не прикладываем. */
  choices: ResumeEditChoices | null,
) {
  const { candidateStore } = deps;
  const manualVacancy = letterVacancySnapshot(deps, vacancyId, cluster);
  return candidateStore.transaction(() => {
    const application = candidateStore.createApplication(candidateId, {
      clusterId: vacancyId,
      stage: 'saved',
      draft: true,
      manualVacancy,
    });
    // Сначала резюме: снимок письма помнит его, и одобрение читается целиком после перезапуска (B711).
    const resume = choices === null ? null : attachApprovedResume(deps, candidateId, {
      applicationId: application.id, cluster, approvedAt, choices,
      ...(input.generalResumeId ? { generalResumeId: input.generalResumeId } : {}),
    });
    const approvalId = randomUUID();
    const snapshot = {
      version: 1, approvalId, vacancyId, applicationId: application.id, approvedAt,
      circle: input.circle, language: input.language, tone: input.tone,
      recipient: input.recipient ?? null, subject: input.subject ?? null, body: input.body,
      usedEvidenceIds: input.usedEvidenceIds, includedWorkplaceIds: input.includedWorkplaceIds, sent: false,
      variantId: input.variantId ?? null, resume, factMark,
    };
    const document = candidateStore.saveDocumentAndLinkApplicationMaterial(
      candidateId,
      application.id,
      'cover_letter',
      {
        kind: 'cover_letter',
        source: 'generated',
        fileName: APPROVED_LETTER_PREFIX + approvalId + '.json',
        mimeType: 'application/json',
        contentBase64: Buffer.from(JSON.stringify(snapshot), 'utf8').toString('base64'),
        extractedText: input.body,
        parseStatus: 'not_applicable',
      },
    ).document;
    return { application, document, resume };
  });
}

export function registerVacancyPitchRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const database = new DatabaseSync(deps.config.databasePath);
  database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  app.addHook('onClose', async () => database.close());
  const editDeps: LetterDeps = {
    ...deps,
    letterDrafts: new SqliteLetterDraftRepository(database, deps.config.dataEncryptionKey),
    resumeEdits: new SqliteResumeEditChoicesRepository(database, deps.config.dataEncryptionKey),
  };
  registerResumeEditRoutes(app, editDeps);
  registerLetterDraftRoutes(app, editDeps);
  const manualApply = registerManualApplyRoutes(app, editDeps, database, writeQueuedLetter);
  app.post(
    '/api/v1/candidate/vacancies/:id/pitch',
    { config: { rateLimit: { max: 60, timeWindow: '1 hour' } } },
    withDeps({ ...deps, manualApply }, handleGenerateVacancyPitch),
  );
  app.post(
    '/api/v1/candidate/vacancies/:id/letter-approvals',
    { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    withDeps(editDeps, handleApproveVacancyLetter),
  );
  app.get('/api/v1/candidate/vacancies/:id/letter-approvals/latest', withDeps(editDeps, handleReadLetterApproval));
  app.post(
    '/api/v1/candidate/vacancies/:id/letter-resume',
    { config: { rateLimit: { max: 240, timeWindow: '1 hour' } } },
    withDeps(editDeps, handlePrepareLetterResume),
  );
  app.put(
    '/api/v1/candidate/vacancies/:id/letter-resume',
    { config: { rateLimit: { max: 240, timeWindow: '1 hour' } } },
    withDeps(editDeps, handleAttachLetterResume),
  );
}
