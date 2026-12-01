import { isStarred, markOfEvents } from '../applicationStar';
import { interviewDayIsOver, stageShowsInterview } from '../../../shared/interviewDate';
import type { DatabaseSync } from 'node:sqlite';
import {
  SqliteApplicationRepository,
  type CreateApplicationInput,
  type PatchApplicationInput,
  type StoredApplication,
  type ApplicationEventKind,
} from '../sqliteApplicationRepository';
import type { SqliteVacancyApplicationRepository, VacancyApplicationInput } from '../sqliteVacancyApplicationRepository';
import { SqliteApplicationMaterialsRepository, type ApplicationMaterialRole, type StoredApplicationMaterial } from '../sqliteApplicationMaterialsRepository';
import {
  SqliteApplicationInterviewRepository,
  type CreateInterviewInput,
  type PatchInterviewInput,
  type StoredApplicationInterview,
} from '../sqliteApplicationInterviewRepository';
import { SqliteApplicationOfferRepository, type ApplicationOfferTerms, type StoredApplicationOffer } from '../sqliteApplicationOfferRepository';
import { SqliteVacancySkipRepository, type StoredVacancySkip, type VacancySkipOrigin } from '../sqliteVacancySkipRepository';
import { SqliteCandidateVisitRepository, type RecordVisitResult } from '../sqliteCandidateVisitRepository';
import type { SqliteWorkspaceRepository } from '../sqliteWorkspaceRepository';
import type { SqliteDocumentRepository } from '../sqliteDocumentRepository';
import type { SealedText } from '../sealedText';
import type { VacancyApplication, VacancyApplicationSnapshot } from '../../../shared/vacancyApplication';
import type { ApplicationStage } from '../../../shared/applicationStage';
import { DEFAULT_APPLICATION_ARCHIVE_STALE_DAYS } from '../../../shared/applicationArchive';
import type { SkipReasonId } from '../../../shared/skipReasons';
import type { VacancyDecision } from '../../vacancies/applyVacancyDecisions';
import { employerOrNone } from '../../../shared/jobCommunity';
import { maskPrivateVacancyCompany } from '../../vacancies/privateEmployerMask';
import { deriveApplicationFields, type ApplicationView } from '../../domain/applicationDerivedFields';
import { defaultProcessProfile } from '../../vacancies/processProfileDefault';
import { ApplicationNotFoundError, CandidateDocumentNotFoundError } from './errors';
import type { SentLookup } from '../../domain/sentApplication';
import { SentPostingIndex } from '../sentPostingIndex';
import { InterviewStagePromotions } from '../interviewStagePromotion';

export interface ReadApplicationOptions {
  readonly now?: string;
  readonly timezoneOffsetMinutes?: number;
  readonly archiveStaleDays?: number;
}

/**
 * B678: снимок карточки снят до отправки и может нести площадку подборки. Отправленный отклик
 * показывает площадку и адрес, с которыми записана сама отправка.
 */
function withSentChannel(
  application: StoredApplication,
  sent: VacancyApplication | null,
): StoredApplication['vacancy'] {
  const { vacancy, stage } = application;
  if (!vacancy || stage === 'saved' || sent?.status !== 'applied') return vacancy;
  return {
    ...vacancy,
    source: sent.vacancy.source || vacancy.source,
    url: sent.vacancy.url || vacancy.url,
  };
}

/**
 * Связывает старый фасад (`vacancy_applications`) с трекером откликов
 * (B251, S1–S2, architecture.md §3–4). Владеет своими репозиториями, чтобы
 * `SqliteCandidateStore` не разрастался сверх гейта 800 строк.
 */
export class ApplicationTrackerController {
  private readonly applications: SqliteApplicationRepository;
  private readonly materials: SqliteApplicationMaterialsRepository;
  private readonly interviews: SqliteApplicationInterviewRepository;
  private readonly offers: SqliteApplicationOfferRepository;
  private readonly skips: SqliteVacancySkipRepository;
  private readonly visits: SqliteCandidateVisitRepository;
  private readonly promotions: InterviewStagePromotions;
  private readonly sentPostings: SentPostingIndex;

  constructor(
    database: DatabaseSync,
    sealedText: SealedText,
    private readonly legacyApplications: SqliteVacancyApplicationRepository,
    private readonly workspaces: SqliteWorkspaceRepository,
    private readonly documents: SqliteDocumentRepository,
    private readonly transaction: <T>(operation: () => T) => T,
  ) {
    this.applications = new SqliteApplicationRepository(database, sealedText);
    this.materials = new SqliteApplicationMaterialsRepository(database);
    this.interviews = new SqliteApplicationInterviewRepository(database, sealedText);
    this.offers = new SqliteApplicationOfferRepository(database, sealedText);
    this.skips = new SqliteVacancySkipRepository(database);
    this.visits = new SqliteCandidateVisitRepository(database);
    this.promotions = new InterviewStagePromotions(database);
    this.sentPostings = new SentPostingIndex(database, sealedText, (candidateId, id) => {
      const application = this.applications.get(candidateId, id);
      if (!application?.clusterId) return application?.vacancy ?? null;
      return withSentChannel(application, legacyApplications.get(candidateId, application.clusterId));
    });
  }

  listLegacy(candidateId: string): VacancyApplication[] {
    return this.legacyApplications.list(candidateId);
  }

  recordLegacy(candidateId: string, input: VacancyApplicationInput): VacancyApplication {
    return this.transaction(() => {
      const stored = this.legacyApplications.record(candidateId, input);
      if (input.status === 'applied') {
        this.applications.recordLegacyApplied(candidateId, input.clusterId, input.vacancy);
      }
      return stored;
    });
  }

  /** Ленивый перенос старых `applied` перед каждым чтением; идемпотентен. */
  list(candidateId: string, options: ReadApplicationOptions = {}): ApplicationView[] {
    const sent = this.legacyApplications
      .list(candidateId)
      .filter((application) => application.status === 'applied');
    const legacyApplied = sent
      .map((application) => ({
        clusterId: application.clusterId,
        vacancy: application.vacancy,
        appliedAt: application.appliedAt,
      }));
    this.applications.migrateLegacyApplied(candidateId, legacyApplied);
    const applications = this.applications.list(candidateId);
    const sentByCluster = new Map(sent.map((item) => [item.clusterId, item]));
    return applications.map((application) =>
      this.toView(application, options, sentByCluster.get(application.clusterId ?? '') ?? null),
    );
  }

  /** B801: id отправленного отклика на эту же вакансию; весь список не читается. */
  findSent(candidateId: string, lookup: SentLookup): string | null {
    return this.sentPostings.find(candidateId, lookup);
  }

  get(candidateId: string, id: string, options: ReadApplicationOptions = {}): ApplicationView | null {
    const application = this.applications.get(candidateId, id);
    return application ? this.toView(application, options) : null;
  }

  create(
    candidateId: string,
    input: CreateApplicationInput & { readonly manualVacancy?: VacancyApplicationSnapshot },
  ): ApplicationView {
    const vacancy = input.manualVacancy ?? input.vacancy;
    const created = this.applications.create(candidateId, {
      ...input,
      vacancy,
      processProfile: input.processProfile ?? defaultProcessProfile(vacancy?.title),
    });
    return this.toView(created, {});
  }

  patch(
    candidateId: string,
    applicationId: string,
    input: PatchApplicationInput,
    archiveStaleDays = DEFAULT_APPLICATION_ARCHIVE_STALE_DAYS,
  ): ApplicationView {
    const application = this.applications.patch(candidateId, applicationId, input);
    return this.toView(application, { archiveStaleDays });
  }

  restoreFromArchive(
    candidateId: string,
    applicationId: string,
    expectedVersion: number,
    archiveStaleDays = DEFAULT_APPLICATION_ARCHIVE_STALE_DAYS,
  ): ApplicationView {
    const restored = this.applications.restoreFromArchive(candidateId, applicationId, expectedVersion);
    return this.toView(restored, { archiveStaleDays });
  }

  recordEvent(
    candidateId: string,
    applicationId: string,
    input: { kind: 'follow_up_sent' | 'thank_you_sent' | 'promise'; occurredAt: string; note?: string | null },
  ): ApplicationView {
    this.applications.recordEvent(candidateId, applicationId, input);
    return this.toView(this.mustGetOwn(candidateId, applicationId), {});
  }

  funnel(candidateId: string): Record<ApplicationStage, number> & { opened: number } {
    const opened = this.legacyApplications.list(candidateId).length;
    return { ...this.applications.funnel(candidateId), opened };
  }

  linkMaterial(
    candidateId: string,
    applicationId: string,
    role: ApplicationMaterialRole,
    documentId: string,
  ): StoredApplicationMaterial {
    this.mustGetOwn(candidateId, applicationId);
    if (!this.documents.belongsToCandidate(candidateId, documentId)) {
      throw new CandidateDocumentNotFoundError();
    }
    const linked = this.materials.link(applicationId, role, documentId);
    this.applications.recordMaterialEvent(candidateId, applicationId, role, documentId);
    return linked;
  }

  linkedMaterialId(candidateId: string, applicationId: string, role: ApplicationMaterialRole): string | null {
    this.mustGetOwn(candidateId, applicationId);
    return this.materials.list(applicationId).find((item) => item.role === role)?.documentId ?? null;
  }

  createInterview(candidateId: string, applicationId: string, input: CreateInterviewInput): StoredApplicationInterview {
    return this.transaction(() => {
      const application = this.mustGetOwn(candidateId, applicationId);
      const promoted = application.stage !== 'interview';
      // Этап меняется сейчас, а не в день интервью: будущая дата выпадала из окна воронки.
      if (promoted) {
        this.applications.patch(candidateId, applicationId, {
          expectedVersion: application.version,
          stage: 'interview',
        });
      }
      const interview = this.placeInterview(application.stage, applicationId, input);
      if (promoted) {
        this.promotions.record({
          applicationId,
          interviewId: interview.id,
          fromStage: application.stage,
          fromStageChangedAt: application.stageChangedAt,
        });
      }
      return interview;
    });
  }

  private placeInterview(
    stageBefore: ApplicationStage,
    applicationId: string,
    input: CreateInterviewInput,
  ): StoredApplicationInterview {
    const parked = stageShowsInterview(stageBefore) ? null : this.upcomingInterview(applicationId);
    if (parked && input.scheduledAt) {
      const moved = this.interviews.patch(applicationId, parked.id, { scheduledAt: input.scheduledAt });
      if (moved) return moved;
    }
    return this.interviews.create(applicationId, input);
  }

  /** The slot a rollback left stored: a return to «Интервью» moves it, keeping its notes. */
  private upcomingInterview(applicationId: string): StoredApplicationInterview | null {
    const now = new Date().toISOString();
    return (
      this.interviews
        .list(applicationId)
        .find((row) => row.scheduledAt && !interviewDayIsOver(row.scheduledAt, now)) ?? null
    );
  }

  patchInterview(
    candidateId: string,
    applicationId: string,
    interviewId: string,
    input: PatchInterviewInput,
  ): StoredApplicationInterview {
    this.mustGetOwn(candidateId, applicationId);
    const patched = this.interviews.patch(applicationId, interviewId, input);
    if (!patched) throw new ApplicationNotFoundError();
    return patched;
  }

  /** Чужой или несуществующий отклик — та же ошибка, что и у правки: маршрут отвечает 404. */
  deleteInterview(candidateId: string, applicationId: string, interviewId: string): boolean {
    this.mustGetOwn(candidateId, applicationId);
    return this.transaction(() => {
      const deleted = this.interviews.delete(applicationId, interviewId);
      if (deleted) this.promotions.undo(applicationId, interviewId, new Date().toISOString());
      return deleted;
    });
  }

  deleteOffer(candidateId: string, applicationId: string): boolean {
    this.mustGetOwn(candidateId, applicationId);
    return this.offers.delete(applicationId);
  }

  putOffer(
    candidateId: string,
    applicationId: string,
    terms: ApplicationOfferTerms,
    respondBy: string | null,
  ): StoredApplicationOffer {
    this.mustGetOwn(candidateId, applicationId);
    return this.offers.put(applicationId, terms, respondBy);
  }

  getOffer(candidateId: string, applicationId: string): StoredApplicationOffer | null {
    this.mustGetOwn(candidateId, applicationId);
    return this.offers.get(applicationId);
  }

  listOffers(candidateId: string): StoredApplicationOffer[] {
    const apps = this.applications.list(candidateId);
    return this.offers.list(apps.map((a) => a.id));
  }

  listSkips(candidateId: string): StoredVacancySkip[] {
    return this.skips.list(candidateId);
  }

  createSkip(
    candidateId: string,
    input: { clusterId: string; reasonId: SkipReasonId; origin: VacancySkipOrigin },
  ): StoredVacancySkip {
    return this.skips.create(candidateId, input, (id, clusterId, reasonId) =>
      this.applications.archiveSavedByCluster(id, clusterId, reasonId),
    );
  }

  deleteSkip(candidateId: string, clusterId: string): boolean {
    return this.skips.delete(candidateId, clusterId, (id, cluster) =>
      this.applications.restoreSkippedByCluster(id, cluster),
    );
  }

  /**
   * Decisions to apply to the matched pool after its cache read (architecture
   * §4, §7): `saved` cards and skips, never included in the cache key.
   */
  listVacancyDecisions(candidateId: string): VacancyDecision[] {
    const saved = this.applications
      .list(candidateId)
      .filter((application) => application.stage === 'saved' && application.clusterId)
      .map((application) => ({ clusterId: application.clusterId as string, status: 'saved' as const }));
    const skipped = this.skips
      .list(candidateId)
      .map((skip) => ({ clusterId: skip.clusterId, status: 'skipped' as const, skipReasonId: skip.reasonId }));
    return [...saved, ...skipped];
  }

  /** Чистое чтение (B675): без ленивого переноса `applied`, как делает `list`. */
  listClusterStages(candidateId: string): Array<{ clusterId: string; stage: ApplicationStage }> {
    return this.applications.listClusterStages(candidateId);
  }

  /** `POST /visits` (architecture.md §4): moves the mark only past 30 minutes. */
  recordVisit(candidateId: string, now: string): RecordVisitResult {
    const workspaceVisit = this.workspaces.recordVisit(
      candidateId,
      now,
      this.visits.getLastVisitedAt(candidateId),
    );
    if (workspaceVisit) return workspaceVisit;
    return this.visits.recordVisit(candidateId, now);
  }

  /** `GET /today` reads the current mark without recording a visit. */
  getSinceLastVisit(candidateId: string): string | null {
    return this.workspaces.getSinceLastVisit(candidateId) ?? this.visits.getSinceLastVisit(candidateId);
  }

  /** `GET /today` digest: vacancies the system closed since the candidate's last visit. */
  countSystemClosuresSince(candidateId: string, since: string): number {
    return this.applications.countSystemClosuresSince(candidateId, since);
  }

  /** `GET /today` "с прошлого визита": stage moves that only the company could have caused. */
  countCompanyEventsSince(candidateId: string, since: string): number {
    return this.applications.countCompanyEventsSince(candidateId, since);
  }

  private mustGetOwn(candidateId: string, applicationId: string): StoredApplication {
    const application = this.applications.get(candidateId, applicationId);
    if (!application) throw new ApplicationNotFoundError();
    return application;
  }

  private sentRecord(application: StoredApplication): VacancyApplication | null {
    if (!application.clusterId) return null;
    return this.legacyApplications.get(application.candidateId, application.clusterId);
  }

  private toView(
    application: StoredApplication,
    options: ReadApplicationOptions,
    sent: VacancyApplication | null = this.sentRecord(application),
  ): ApplicationView {
    const events = this.applications.listEvents(application.candidateId, application.id);
    const materials = this.materials
      .list(application.id)
      .filter((material) => this.documents.belongsToCandidate(application.candidateId, material.documentId));
    const interviews = this.interviews.list(application.id);
    const offer = this.offers.get(application.id);
    const derived = deriveApplicationFields({
      application,
      events,
      materials,
      interviews,
      now: options.now,
      timezoneOffsetMinutes: options.timezoneOffsetMinutes,
    });
    return {
      ...application,
      vacancy: namedEmployer(withSentChannel(application, sent), application.clusterId),
      ...derived,
      starred: isStarred(application.stage, markOfEvents(events)),
      offer: offer ?? null,
      archiveStaleDays: options.archiveStaleDays ?? DEFAULT_APPLICATION_ARCHIVE_STALE_DAYS,
    };
  }
}

/** B801: имя страницы-сообщества в снимке отклика — не работодатель. B815: ФИО частного лица — тоже. */
function namedEmployer(
  vacancy: ApplicationView['vacancy'],
  clusterId: string | null,
): ApplicationView['vacancy'] {
  return vacancy
    ? maskPrivateVacancyCompany({ ...vacancy, company: employerOrNone(vacancy.company) }, clusterId)
    : vacancy;
}

/** Kept for readability at call sites that only need the event-kind union. */
export type { ApplicationEventKind };
