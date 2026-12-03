import { residenceForVacancy } from '../../shared/residenceForVacancy';
import { createHash } from 'node:crypto';
import type { StoredCandidateDocument } from '../data/candidateStore';
import type { ResumeDocument, TargetedResumeSlice } from '../domain/resumeStudioTypes';
import type { StoredResumeVersion } from '../domain/resumeVersions';
import { buildTargetedResumeSlice } from '../domain/resumeStudio';
import { translatedDocument } from '../domain/resumeTranslation';
import { relevanceOf, type ResumeRelevance } from '../domain/resumeRelevance';
import { fitVacancyResume } from '../domain/resumeSheetVolume';
import { tailorResumeSlice } from '../domain/resumeVacancyEdits';
import { resolveRowVacancyCluster } from '../vacancies/poolVacancyCluster';
import { wasSent } from '../../shared/applicationSent';
import { NO_EDIT_CHOICES, type ResumeEditChoices } from '../../shared/resumeVacancyEdits';
import type { VacancyCluster } from '../domain/unifiedVacancy';
import type { RouteDeps } from './deps';
import { candidatePlan } from './helpers';
import { buildVersionContent, canonicalJson, currentMaster, type CandidateResumeMaster } from './resumeMaster';
import { readVacancyFitTarget, vacancyFitContext } from './vacancyFitContext';

/** Пределы схемы версии резюме (`resumeVersionContentSchema`). */
const MAX_TITLE_LENGTH = 160;
const MAX_REQUIREMENTS = 50;
const MAX_REQUIREMENT_LENGTH = 160;
const SNAPSHOT_PREFIX = 'approved-resume-';

/**
 * `targeted` — резюме под вакансию (Standard и выше), `master` — снимок общего резюме без подгонки (Free),
 * `general` — уже готовое общее резюме кандидата, которое он приложил сам, когда снимок не создался.
 */
export type AttachedResumeKind = 'targeted' | 'master' | 'general';

export interface AttachedResume {
  readonly kind: AttachedResumeKind;
  readonly versionId: string | null;
  readonly documentId: string;
  /** Когда снят снимок резюме. */
  readonly snapshotAt: string;
}

export interface LetterResumeState {
  /** Есть опыт работы: резюме существует и приложится к отклику. */
  readonly available: boolean;
  readonly kind: 'targeted' | 'master';
}

export interface GeneralResume {
  readonly documentId: string;
  readonly fileName: string;
}

/** Снимок резюме не создался: письмо не одобряется молча без резюме (решение владельца 08.11). */
export class ResumeSnapshotError extends Error {
  constructor(cause: unknown) {
    super('letter approval resume snapshot failed', { cause });
    this.name = 'ResumeSnapshotError';
  }
}

/**
 * Резюме есть, если в собранном мастер-документе есть хотя бы одно место работы. Проверяется документ,
 * а не черновик: место без подтверждённого факта в снимок не попадает. «О себе» без
 * опыта не считается: приложилась бы почти одна шапка.
 */
export function hasAttachableResume(document: ResumeDocument): boolean {
  return document.experience.length > 0;
}

/** Резюме под вакансию — функция Standard и выше; Free прикладывает общее резюме. Тариф — `candidatePlan`. */
export function letterResumeKind(deps: RouteDeps, candidateId: string): LetterResumeState['kind'] {
  return candidatePlan(deps, candidateId) === 'free' ? 'master' : 'targeted';
}

export function letterResumeState(deps: RouteDeps, candidateId: string, document: ResumeDocument): LetterResumeState {
  return { available: hasAttachableResume(document), kind: letterResumeKind(deps, candidateId) };
}

/**
 * Одна версия на вакансию и ревизию мастер-резюме: повторное одобрение находит ту же версию,
 * а изменённое резюме даёт новую. Формат UUID нужен маршруту версий.
 */
/**
 * Правило сборки версии под вакансию. B713: версии до него перечисляли места работы без пунктов, и
 * одобренная такая версия возвращалась бы для той же вакансии и ревизии; новая сборка даёт новый id.
 */
export const TARGETED_RESUME_BUILD = 'b785-results-first';

/**
 * Версия — то, что собрано: подгонка по разбору вакансии, правки и перевод. Id из содержимого, поэтому
 * обновлённый разбор или новая редакция перевода собирают новую версию, а RU и EN листы всегда из одного
 * отбора пунктов (B785, Wildberries 40247: русский лист оставался прежней сборкой).
 */
function stableVersionId(candidateId: string, vacancyId: string, masterRevision: string, snapshot: unknown): string {
  const hex = createHash('sha256')
    .update(['letter-approval-resume', TARGETED_RESUME_BUILD, candidateId, vacancyId, masterRevision, canonicalJson(snapshot)].join('\u0000'))
    .digest('hex');
  const variant = ((Number.parseInt(hex[16] ?? '0', 16) & 0x3) | 0x8).toString(16);
  return [hex.slice(0, 8), hex.slice(8, 12), '5' + hex.slice(13, 16), variant + hex.slice(17, 20), hex.slice(20, 32)].join('-');
}

function versionTarget(cluster: VacancyCluster): { title: string; requirements: string[] } {
  const title = cluster.canonicalTitle.trim().slice(0, MAX_TITLE_LENGTH) || 'Резюме под вакансию';
  const requirements = cluster.skills
    .map((skill) => skill.trim().slice(0, MAX_REQUIREMENT_LENGTH))
    .filter(Boolean)
    .slice(0, MAX_REQUIREMENTS);
  return { title, requirements };
}

/** Резюме под вакансию до правок: их перечень и решения кандидата считаются от него. */
export function targetedSliceFor(master: CandidateResumeMaster, cluster: VacancyCluster) {
  return buildTargetedResumeSlice(master.document, versionTarget(cluster));
}

/** Готовый разбор процента по вакансии: модель здесь не зовётся. */
function vacancyRelevance(deps: RouteDeps, candidateId: string, cluster: VacancyCluster): ResumeRelevance {
  const target = deps.vacancyMechanics ? readVacancyFitTarget(deps, cluster.id) : undefined;
  const view = target && deps.vacancyMechanics
    ? deps.vacancyMechanics.view(vacancyFitContext(deps, candidateId, target, []), { queueRequirements: false })
    : null;
  return relevanceOf(view, cluster.skills);
}

const VERSION_FILE = /-(\p{Hex_Digit}{8}(?:-\p{Hex_Digit}{4}){3}-\p{Hex_Digit}{12})\.json$/u;

/** Снимок резюме, с которым отклик уже ушёл: после отправки он не пересобирается. */
function sentSnapshot(deps: RouteDeps, candidateId: string, applicationId: string) {
  const application = deps.candidateStore.getApplication(candidateId, applicationId);
  return application && wasSent(application) ? linkedSnapshot(deps, candidateId, applicationId) : undefined;
}

function sentVersion(deps: RouteDeps, candidateId: string, cluster: VacancyCluster): StoredResumeVersion | undefined {
  for (const application of deps.candidateStore.listApplications(candidateId)) {
    if (!wasSent(application)) continue;
    const { clusterId } = application;
    const same =
      clusterId === cluster.id ||
      (clusterId !== null && resolveRowVacancyCluster(deps.multiSourceEngine, clusterId)?.id === cluster.id);
    if (!same) continue;
    const versionId = VERSION_FILE.exec(sentSnapshot(deps, candidateId, application.id)?.fileName ?? '')?.[1];
    const version = versionId ? candidateVersion(deps, candidateId, versionId) : undefined;
    if (version) return version;
  }
  return undefined;
}

const candidateVersion = (deps: RouteDeps, candidateId: string, versionId: string) =>
  deps.candidateStore.getResumeVersion(candidateId, versionId) ?? undefined;

/** Существующая механика версий: черновик из мастер-резюме, затем одобрение тем же содержимым. */
/** B641: город проживания остаётся в резюме, только если вакансия в этом же городе. */
export function withVacancyResidence<T extends { readonly document: ResumeDocument }>(fitted: T, cluster: Pick<VacancyCluster, 'canonicalLocation' | 'isRemote'>): T {
  const { contact } = fitted.document;
  const location = residenceForVacancy(contact.location, { location: cluster.canonicalLocation, isRemote: cluster.isRemote }) ?? null;
  return location === contact.location ? fitted : { ...fitted, document: { ...fitted.document, contact: { ...contact, location } } };
}

function approvedVersion(
  deps: RouteDeps,
  candidateId: string,
  master: CandidateResumeMaster,
  cluster: VacancyCluster,
  choices: ResumeEditChoices,
): StoredResumeVersion {
  const sent = sentVersion(deps, candidateId, cluster);
  if (sent) return sent;
  const tailor = (slice: ReturnType<typeof targetedSliceFor>) => tailorResumeSlice(slice, choices);
  // Факты показывают, как кандидат сам пишет названия латиницей.
  const facts = [master.document.about ?? '', ...(deps.candidateStore.getSnapshot(candidateId).memory ?? []).flatMap((fact) =>
    fact.sensitive === true ? [] : [fact.statement],
  )];
  const translate = (fitted: ResumeDocument, tailored: ResumeDocument) =>
    translatedDocument(fitted, choices.lang, choices.translations ?? {}, tailored, facts);
  const { candidateStore } = deps;
  const relevance = vacancyRelevance(deps, candidateId, cluster);
  const fit = (slice: TargetedResumeSlice) => withVacancyResidence(fitVacancyResume(slice, relevance), cluster);
  const { title, requirements } = versionTarget(cluster);
  const draft = buildVersionContent(master, title, requirements, 'draft', tailor, translate, fit);
  // Разбор появился или обновился после прежней версии: она собирается заново, уже по нему.
  const versionId = stableVersionId(candidateId, cluster.id, master.revision, draft.snapshot);
  const created = candidateStore.createResumeVersion(
    candidateId,
    versionId,
    master.revision,
    { ...draft, vacancyId: cluster.id },
  );
  const version = created.status === 'id_conflict'
    ? candidateStore.getResumeVersion(candidateId, versionId)
    : created.version;
  if (!version) throw new Error('letter approval resume version could not be read');
  if (version.status !== 'draft') return version;
  const approved = candidateStore.updateResumeVersion(
    candidateId,
    versionId,
    version.revision,
    master.revision,
    { ...buildVersionContent(master, title, requirements, 'approved', tailor, translate, fit), vacancyId: cluster.id },
  );
  return approved.status === 'updated' ? approved.version : version;
}

function snapshotFilePrefix(applicationId: string): string {
  return SNAPSHOT_PREFIX + applicationId + '-';
}

function newest(documents: readonly StoredCandidateDocument[]): StoredCandidateDocument | undefined {
  return documents.reduce<StoredCandidateDocument | undefined>(
    (latest, document) => (!latest || document.createdAt > latest.createdAt ? document : latest),
    undefined,
  );
}

/**
 * Привязанный снимок заявки — последний созданный: каждая привязка создаёт новый документ, а повтор
 * с тем же снимком ничего не создаёт. Так дубль виден без отдельного чтения материалов заявки.
 */
function linkedSnapshot(deps: RouteDeps, candidateId: string, applicationId: string) {
  const { candidateStore } = deps;
  if (!candidateStore.getApplication(candidateId, applicationId)?.materials.resume) return undefined;
  const prefix = snapshotFilePrefix(applicationId);
  return newest(
    candidateStore
      .getSnapshot(candidateId)
      .documents.filter((document) => document.kind === 'resume' && document.fileName.startsWith(prefix)),
  );
}

/** Общее резюме, которое кандидат загрузил или импортировал сам; снимки одобрений сюда не входят. */
export function generalResumeOf(deps: RouteDeps, candidateId: string): GeneralResume | null {
  const document = newest(
    deps.candidateStore
      .getSnapshot(candidateId)
      .documents.filter((item) => item.kind === 'resume' && item.source !== 'generated' && !item.fileName.startsWith(SNAPSHOT_PREFIX)),
  );
  return document ? { documentId: document.id, fileName: document.fileName } : null;
}

interface SnapshotPlan {
  readonly kind: 'targeted' | 'master';
  readonly versionId: string | null;
  readonly fileName: string;
  readonly snapshotAt: string;
  readonly content: Record<string, unknown>;
}

function targetedPlan(deps: RouteDeps, candidateId: string, applicationId: string, master: CandidateResumeMaster, cluster: VacancyCluster, choices: ResumeEditChoices): SnapshotPlan {
  return versionPlan(applicationId, approvedVersion(deps, candidateId, master, cluster, choices));
}

function versionPlan(applicationId: string, version: StoredResumeVersion): SnapshotPlan {
  return {
    kind: 'targeted',
    versionId: version.id,
    fileName: snapshotFilePrefix(applicationId) + version.id + '.json',
    snapshotAt: version.createdAt,
    content: { resumeVersionId: version.id, sourceMasterRevision: version.sourceMasterRevision, title: version.title, snapshot: version.snapshot },
  };
}

/** Free: общее резюме как есть, без подгонки под вакансию и без версии «под вакансию». */
function masterPlan(applicationId: string, master: CandidateResumeMaster, approvedAt: string, cluster: VacancyCluster): SnapshotPlan {
  const { document } = withVacancyResidence({ document: master.document }, cluster);
  const revisionKey = createHash('sha256').update(master.revision).digest('hex').slice(0, 32);
  return {
    kind: 'master',
    versionId: null,
    fileName: snapshotFilePrefix(applicationId) + 'master-' + revisionKey + '.json',
    snapshotAt: approvedAt,
    content: { resumeVersionId: null, sourceMasterRevision: master.revision, title: 'Общее резюме', snapshot: { document } },
  };
}

function planSnapshot(deps: RouteDeps, candidateId: string, applicationId: string, cluster: VacancyCluster, approvedAt: string, master: CandidateResumeMaster, choices: ResumeEditChoices): SnapshotPlan {
  return letterResumeKind(deps, candidateId) === 'master'
    ? masterPlan(applicationId, master, approvedAt, cluster)
    : targetedPlan(deps, candidateId, applicationId, master, cluster, choices);
}

/** Кнопка «Подготовить резюме»: повторяет создание снимка, не трогая письмо и заявку. */
/** B631: the version id lets the letter open the resume it will attach in a panel over itself. */
export function prepareLetterResume(
  deps: RouteDeps,
  candidateId: string,
  cluster: VacancyCluster,
  choices: ResumeEditChoices = NO_EDIT_CHOICES,
): LetterResumeState & { readonly versionId: string | null } {
  const master = currentMaster(deps, candidateId);
  const state = letterResumeState(deps, candidateId, master.document);
  if (!state.available || state.kind === 'master') return { ...state, versionId: null };
  try {
    return { ...state, versionId: approvedVersion(deps, candidateId, master, cluster, choices).id };
  } catch (error) {
    throw new ResumeSnapshotError(error);
  }
}

/** Версия под вакансию, приложенная к отклику сейчас; файл, который кандидат приложил сам, — `null`. */
export function attachedVersion(deps: RouteDeps, candidateId: string, applicationId: string): AttachedResume | null {
  const linked = linkedSnapshot(deps, candidateId, applicationId);
  const versionId = linked ? VERSION_FILE.exec(linked.fileName)?.[1] : undefined;
  if (!linked || !versionId) return null;
  if (deps.candidateStore.linkedMaterialId(candidateId, applicationId, 'resume') !== linked.id) return null;
  return { kind: 'targeted', versionId, documentId: linked.id, snapshotAt: linked.createdAt };
}

/** Одобренный отклик ещё не ушёл, и к нему приложена версия под вакансию: её можно заменить (B785). */
export function canReplaceResume(deps: RouteDeps, candidateId: string, applicationId: string): boolean {
  const application = deps.candidateStore.getApplication(candidateId, applicationId);
  return Boolean(application && !wasSent(application) && attachedVersion(deps, candidateId, applicationId));
}

/** «Одобрить резюме»: прикладывает ровно показанную версию этой вакансии; нельзя — `null`. */
export function attachShownVersion(deps: RouteDeps, candidateId: string, applicationId: string, cluster: VacancyCluster, versionId: string): AttachedResume | null {
  if (!canReplaceResume(deps, candidateId, applicationId)) return null;
  const current = attachedVersion(deps, candidateId, applicationId);
  if (current?.versionId === versionId) return current;
  const version = candidateVersion(deps, candidateId, versionId);
  if (!version || version.vacancyId !== cluster.id || version.status === 'draft') return null;
  return saveSnapshot(deps, candidateId, versionPlan(applicationId, version), {
    applicationId, cluster, approvedAt: new Date().toISOString(),
  });
}

/** Снимок не создался, и кандидат выбрал своё общее резюме: привязываем его как есть. */
function attachGeneralResume(deps: RouteDeps, candidateId: string, applicationId: string, documentId: string): AttachedResume | undefined {
  const general = generalResumeOf(deps, candidateId);
  if (general?.documentId !== documentId) return undefined;
  const document = deps.candidateStore.getDocument(candidateId, documentId);
  if (!document) return undefined;
  deps.candidateStore.linkApplicationMaterial(candidateId, applicationId, 'resume', documentId);
  return { kind: 'general', versionId: null, documentId, snapshotAt: document.createdAt };
}

export interface AttachResumeInput {
  readonly applicationId: string;
  readonly cluster: VacancyCluster;
  readonly approvedAt: string;
  readonly generalResumeId?: string;
  /** Решения кандидата по правкам под вакансию (B785). */
  readonly choices?: ResumeEditChoices;
}

function saveSnapshot(deps: RouteDeps, candidateId: string, plan: SnapshotPlan, { applicationId, cluster, approvedAt }: Pick<AttachResumeInput, 'applicationId' | 'cluster' | 'approvedAt'>): AttachedResume {
  const content = { version: 1, kind: plan.kind, ...plan.content, vacancyId: cluster.id, applicationId, approvedAt, sent: false };
  // Без разобранного текста: снимок не попадает в знания консультанта, там уже есть мастер-резюме.
  const { document } = deps.candidateStore.saveDocumentAndLinkApplicationMaterial(candidateId, applicationId, 'resume', {
    kind: 'resume',
    source: 'generated',
    fileName: plan.fileName,
    mimeType: 'application/json',
    contentBase64: Buffer.from(JSON.stringify(content), 'utf8').toString('base64'),
    parseStatus: 'not_applicable',
  });
  return { kind: plan.kind, versionId: plan.versionId, documentId: document.id, snapshotAt: plan.snapshotAt };
}

/**
 * При одобрении письма к заявке привязывается снимок резюме (решение владельца 06.11: резюме уходит
 * во всех каналах). Ничего не отправляется. Вызывается внутри транзакции одобрения: сбой снимка
 * бросает `ResumeSnapshotError`, и письмо не одобряется. Опыта нет — `null`, письмо его не обещает.
 */
export function attachApprovedResume(deps: RouteDeps, candidateId: string, input: AttachResumeInput): AttachedResume | null {
  const { applicationId, cluster, approvedAt, generalResumeId } = input;
  const master = currentMaster(deps, candidateId);
  if (!hasAttachableResume(master.document)) return null;
  const sent = sentSnapshot(deps, candidateId, applicationId);
  if (sent) {
    const versionId = VERSION_FILE.exec(sent.fileName)?.[1] ?? null;
    return { kind: versionId ? 'targeted' : 'master', versionId, documentId: sent.id, snapshotAt: sent.createdAt };
  }
  if (generalResumeId) {
    const general = attachGeneralResume(deps, candidateId, applicationId, generalResumeId);
    if (general) return general;
  }
  try {
    const linked = linkedSnapshot(deps, candidateId, applicationId);
    const plan = planSnapshot(deps, candidateId, applicationId, cluster, approvedAt, master, input.choices ?? NO_EDIT_CHOICES);
    if (linked?.fileName === plan.fileName) {
      return { kind: plan.kind, versionId: plan.versionId, documentId: linked.id, snapshotAt: plan.kind === 'master' ? linked.createdAt : plan.snapshotAt };
    }
    return saveSnapshot(deps, candidateId, plan, { applicationId, cluster, approvedAt });
  } catch (error) {
    throw new ResumeSnapshotError(error);
  }
}
