import type { FootprintFinding } from '../server/osint/adapters/footprintAdapter';
import type { FootprintRemoval } from './footprintRemoval';

export type FootprintAdapterId =
  | 'sherlock' | 'maigret' | 'hibp' | 'wayback' | 'exa' | 'youtube'
  | 'instagram' | 'tiktok' | 'reddit';
export type FootprintReview = 'unreviewed' | 'confirmed_self' | 'not_self' | 'hidden';
export type FootprintChecklistMark =
  | 'password_changed'
  | 'account_closed'
  | 'account_kept'
  | 'added_to_profile';
export type FootprintAdapterState = 'not_run' | 'pending' | 'checked' | 'not_connected' | 'source_error';
export type CandidateFootprintAuditState = 'pending' | 'completed' | 'failed';

export interface CandidateFootprintFinding extends FootprintFinding {
  readonly id: string;
  readonly sources: readonly string[];
  readonly receipts: readonly FootprintFinding['receipt'][];
  readonly automatedMatch: 'likely_self' | 'unknown';
  readonly review: FootprintReview;
  /** B544: the candidate's follow-up mark for the sanitation checklist, kept on the server. */
  readonly checklistMark?: FootprintChecklistMark;
  /** B544: the adapter saw an old or duplicate account. */
  readonly staleAccount?: boolean;
  /** B544: the profile fact «Добавить в профиль» created from this finding. */
  readonly profileFactId?: string;
  /** B382: «В профиль» само подтвердило находку; «Отменить» возвращает её в неразобранные. */
  readonly confirmedByAdd?: boolean;
  /** B382: removal request sent by the candidate and the last recheck of the finding URL. */
  readonly removal?: FootprintRemoval;
}

export interface CandidateFootprintAdapterStatus {
  readonly adapterId: FootprintAdapterId;
  readonly state: FootprintAdapterState;
  readonly sourcesChecked: number;
  readonly findingsCount: number;
  readonly checkedAt?: string;
}

export interface CandidateFootprintAudit {
  readonly id: string;
  readonly candidateId: string;
  readonly state: CandidateFootprintAuditState;
  readonly selectedQueryIds: readonly string[];
  readonly adapterStatuses: readonly CandidateFootprintAdapterStatus[];
  readonly findings: readonly CandidateFootprintFinding[];
  readonly ownershipConfirmedAt: string;
  readonly startedAt: string;
  readonly completedAt?: string;
  /** B668: запросы по ссылкам, добавленным кандидатом после запуска, — для повтора. */
  readonly addedQueryIds?: readonly string[];
  /** B645 p02: расхождения с резюме, отмеченные «Это не проблема», — по ключу содержания. */
  readonly hiddenMismatches?: readonly string[];
}

export interface CandidateFootprintConsentState {
  readonly approved: boolean;
  readonly granted: boolean;
  readonly versionId: string;
}

export type SourceCapabilityStatus = 'available' | 'prepared' | 'future';

export interface FootprintAdapterRegistryItem {
  readonly id: string;
  readonly title: string;
  readonly status: SourceCapabilityStatus;
  readonly description?: string;
}

export const FOOTPRINT_ADAPTER_REGISTRY: readonly FootprintAdapterRegistryItem[] = [
  {
    id: 'documentMetadata',
    title: 'Метаданные файлов',
    status: 'prepared',
    description: 'Извлечение автора, компании и путей из PDF, DOCX и JPEG',
  },
  {
    id: 'githubSecrets',
    title: 'Секреты в коде',
    status: 'prepared',
    description: 'Поиск открытых ключей API, AWS, GitHub и Slack в репозиториях',
  },
] as const;
