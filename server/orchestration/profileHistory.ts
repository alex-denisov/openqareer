import { randomUUID } from 'node:crypto';
import type { CandidateStore } from '../data/candidateStore';
import {
  acceptedBulletsOf,
  FACT_REWRITE_COMMAND_PREFIX,
  rewriteHistoryText,
} from '../data/factRewriteConfirmation';
import type {
  FactTrustState,
  ProfileChangeActor,
  ProfileChangeEntry,
} from '../data/sqliteProfileChangeLogRepository';
import {
  currentProfileValue,
  describeSectionChange,
  displayNameOf,
  withProfileValue,
} from '../domain/profileChangeDiff';
import type { ProfileRevisionRecord } from '../data/sqliteProfileRevisionRepository';
import { EMPTY_RESUME_DRAFT } from '../domain/resumeDraft';
import { buildResumeStudioProjection } from '../domain/resumeStudio';
import { LEGACY_REWRITE_PREFIX, legacyRewriteItems } from './profileHistoryRewrites';
import { experienceFactIds } from './careerCommandDispatcher';
import { experienceEntryView } from './profileHistoryBullets';

export const PROFILE_HISTORY_PAGE_SIZE = 20;
const CANDIDATE_CONFIRMED = 'candidate-confirmed';
const LEGACY_PREFIX = 'revision:';

export class ProfileChangeNotFoundError extends Error {
  constructor() {
    super('Изменение не найдено.');
  }
}

export class ProfileChangeAlreadyRevertedError extends Error {
  constructor() {
    super('Это изменение уже возвращено.');
  }
}

/** The value changed after this entry, so returning it would overwrite a newer edit. */
export class ProfileChangeConflictError extends Error {
  constructor() {
    super('С тех пор это место изменилось. Вернуть прежнее значение нельзя.');
  }
}

export interface ProfileHistoryItem {
  readonly id: string;
  readonly actor: ProfileChangeActor;
  readonly section: string;
  readonly kind: ProfileChangeEntry['kind'];
  readonly itemId: string | null;
  readonly label: string;
  readonly previousText: string;
  readonly appliedText: string;
  /** Changed bullets, shown collapsed behind «Показать изменения». */
  readonly details?: readonly string[];
  readonly createdAt: string;
  readonly revertedAt: string | null;
}

/** Источник правки для отбора на p10: кандидат или консультант. */
export const PROFILE_HISTORY_SOURCES = ['candidate', 'consultant'] as const;
export type ProfileHistorySource = (typeof PROFILE_HISTORY_SOURCES)[number];

export interface ProfileHistoryPage {
  readonly entries: readonly ProfileHistoryItem[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  /** Счёт правок по источникам, без учёта отбора. */
  readonly sources: Readonly<Record<'all' | ProfileHistorySource, number>>;
}

export function listProfileHistory(
  store: CandidateStore,
  candidateId: string,
  page: number,
  source?: ProfileHistorySource,
): ProfileHistoryPage {
  const allLegacy = [
    ...legacyRevisionItems(store, candidateId),
    ...legacyRewriteItems(store, candidateId, store.getSnapshot(candidateId)),
  ];
  // Правки до журнала сделаны консультантом.
  const legacy = source === 'candidate' ? [] : allLegacy;
  const snapshot = store.getSnapshot(candidateId);
  const statements = new Map(snapshot.memory.map((memory) => [memory.id, memory.statement]));
  const shown = (actor?: ProfileHistorySource) =>
    store.profileChangeLog
      .list(candidateId, 0, Math.max(1, store.profileChangeLog.count(candidateId, actor)), actor)
      .entries.map((entry) => toHistoryItem(entry, (id) => statements.get(id) ?? null))
      .filter((item): item is ProfileHistoryItem => item !== null);
  const visible = shown(source);
  const all = source ? shown().length : visible.length;
  const window = (page + 1) * PROFILE_HISTORY_PAGE_SIZE;
  const merged = [...visible, ...legacy]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(page * PROFILE_HISTORY_PAGE_SIZE, window);
  return {
    entries: merged,
    total: visible.length + legacy.length,
    page,
    pageSize: PROFILE_HISTORY_PAGE_SIZE,
    sources: {
      all: all + allLegacy.length,
      candidate: source === 'candidate' ? visible.length : shown('candidate').length,
      consultant:
        (source === 'consultant' ? visible.length : shown('consultant').length) + allLegacy.length,
    },
  };
}

function describeEntry(entry: ProfileChangeEntry) {
  if (entry.commandId?.startsWith(FACT_REWRITE_COMMAND_PREFIX)) {
    return {
      previousText: '',
      ...rewriteHistoryText(entry.label, acceptedBulletsOf(entry.applied)),
    };
  }
  return describeSectionChange(entry.section, entry.previous, entry.applied);
}

/** Строка истории; `null` — правка без видимых изменений (только служебные ссылки места). */
function toHistoryItem(
  entry: ProfileChangeEntry,
  statementOf: (memoryId: string) => string | null,
): ProfileHistoryItem | null {
  const view = experienceEntryView(entry, statementOf);
  if (view.kind === 'hidden') return null;
  const item = {
    id: entry.id,
    actor: entry.actor,
    section: entry.section,
    kind: entry.kind,
    itemId: entry.itemId,
    label:
      entry.section === 'skills'
        ? displayNameOf(entry.previous, entry.applied, entry.label)
        : entry.label,
    ...describeEntry(entry),
    createdAt: entry.createdAt,
    revertedAt: entry.revertedAt,
  };
  return view.kind === 'resultLine'
    ? { ...item, label: view.label, previousText: view.previousText, appliedText: view.appliedText }
    : item;
}

/**
 * Consultant edits accepted before profile_change_log existed live only in
 * profile_revisions. They join the history read-only; «Вернуть» uses the command revert.
 */
function legacyRevisions(store: CandidateStore, candidateId: string): ProfileRevisionRecord[] {
  return store.profileRevisionRepo
    .listRevisions(candidateId)
    .filter((revision) => !store.profileChangeLog.getByCommandId(candidateId, revision.commandId));
}

function legacyRevisionItems(store: CandidateStore, candidateId: string): ProfileHistoryItem[] {
  const revisions = legacyRevisions(store, candidateId);
  if (revisions.length === 0) return [];
  const experience = store.getSnapshot(candidateId).resume?.draft.experience ?? [];
  return revisions.map((revision) => {
    const place = experience.find((item) => item.id === revision.experienceId);
    const label =
      revision.section === 'experience'
        ? [place?.title, place?.employer].filter(Boolean).join(' · ')
        : displayNameOf(revision.previousText, revision.appliedText, revision.experienceId ?? '');
    return {
      id: `${LEGACY_PREFIX}${revision.id}`,
      actor: 'consultant',
      section: revision.section,
      kind: 'value',
      itemId: revision.experienceId ?? null,
      label,
      ...describeSectionChange(revision.section, revision.previousText, revision.appliedText),
      createdAt: revision.createdAt,
      revertedAt: revision.revertedAt ?? null,
    };
  });
}

/**
 * The explicit «Подтвердить» on a workplace: every fact of the entry becomes
 * candidate-confirmed. Returns false when the entry does not exist.
 */
export function confirmExperience(
  store: CandidateStore,
  candidateId: string,
  experienceId: string,
): boolean {
  return store.transaction(() => {
    const draft = store.getSnapshot(candidateId).resume?.draft;
    const entry = draft?.experience.find((item) => item.id === experienceId);
    if (!entry) return false;
    const states = store.profileChangeLog.readFactStates(candidateId, experienceFactIds(entry));
    const changed = states.filter(
      (state) => state.status !== 'confirmed' || state.confidence !== CANDIDATE_CONFIRMED,
    );
    if (changed.length === 0) return true;
    const createdAt = new Date().toISOString();
    store.profileChangeLog.writeFactStates(candidateId, changed.map(confirmed), createdAt);
    store.profileChangeLog.record({
      id: randomUUID(),
      candidateId,
      actor: 'candidate',
      section: 'experience',
      kind: 'confirmation',
      itemId: experienceId,
      label: [entry.title, entry.employer].filter(Boolean).join(' · '),
      previous: 'Не подтверждено вами',
      applied: 'Подтверждено вами',
      commandId: null,
      factStates: changed,
      createdAt,
    });
    return true;
  });
}

/**
 * «Вернуть» from the history. A consultant entry goes through the command's
 * own revert; the rest compare the current value with the logged one first.
 */
export async function revertProfileChange(
  store: CandidateStore,
  candidateId: string,
  changeId: string,
  revertCommand: (commandId: string) => Promise<unknown>,
): Promise<void> {
  if (changeId.startsWith(LEGACY_REWRITE_PREFIX)) {
    const rewriteId = changeId.slice(LEGACY_REWRITE_PREFIX.length);
    if (!store.revertExperienceFactRewrite(candidateId, rewriteId)) {
      throw new ProfileChangeNotFoundError();
    }
    return;
  }
  if (changeId.startsWith(LEGACY_PREFIX)) {
    const revisionId = changeId.slice(LEGACY_PREFIX.length);
    const revision = legacyRevisions(store, candidateId).find((item) => item.id === revisionId);
    if (!revision) throw new ProfileChangeNotFoundError();
    if (revision.revertedAt) throw new ProfileChangeAlreadyRevertedError();
    await revertCommand(revision.commandId);
    return;
  }
  const entry = store.profileChangeLog.get(candidateId, changeId);
  if (!entry) throw new ProfileChangeNotFoundError();
  if (entry.revertedAt) throw new ProfileChangeAlreadyRevertedError();
  if (entry.commandId?.startsWith(FACT_REWRITE_COMMAND_PREFIX)) {
    const rewriteId = entry.commandId.slice(FACT_REWRITE_COMMAND_PREFIX.length);
    if (!store.revertExperienceFactRewrite(candidateId, rewriteId)) {
      throw new ProfileChangeAlreadyRevertedError();
    }
    return;
  }
  if (entry.commandId) {
    await revertCommand(entry.commandId);
    return;
  }
  store.transaction(() => {
    const revertedAt = new Date().toISOString();
    if (entry.kind === 'confirmation') {
      revertConfirmation(store, candidateId, entry, revertedAt);
    } else {
      revertValue(store, candidateId, entry);
    }
    store.profileChangeLog.markReverted(candidateId, entry.id, revertedAt);
  });
}

export class ProfileChangeNotRevertedError extends Error {
  constructor() {
    super('Эта правка сейчас действует: возвращать нечего.');
  }
}

/** Разделы журнала, которые живут не в профиле: их правят на своих экранах. */
const OUTSIDE_DRAFT_SECTIONS: ReadonlySet<string> = new Set(['status', 'photo', 'income']);

/**
 * B673: «Вернуть» у отменённой правки — применить её снова. Только правка
 * значения профиля, сделанная без команды консультанта; если с момента отмены
 * место изменилось, новое значение не затираем.
 */
export function reapplyProfileChange(
  store: CandidateStore,
  candidateId: string,
  changeId: string,
): void {
  const entry = store.profileChangeLog.get(candidateId, changeId);
  if (!entry) throw new ProfileChangeNotFoundError();
  if (!entry.revertedAt) throw new ProfileChangeNotRevertedError();
  const plainValue =
    entry.kind === 'value' && !entry.commandId && !OUTSIDE_DRAFT_SECTIONS.has(entry.section);
  if (!plainValue) throw new ProfileChangeConflictError();
  store.transaction(() => {
    const snapshot = store.getSnapshot(candidateId);
    const draft = snapshot.resume?.draft ?? EMPTY_RESUME_DRAFT;
    if (currentProfileValue(draft, entry.section, entry.itemId) !== entry.previous) {
      throw new ProfileChangeConflictError();
    }
    const applied = withProfileValue(draft, entry.section, entry.itemId, entry.applied);
    const projection = buildResumeStudioProjection({ ...applied, evidence: snapshot.memory });
    store.saveResumeDraft(candidateId, applied, projection.evidenceSnapshot);
    store.profileChangeLog.markReapplied(candidateId, entry.id);
  });
}

function revertConfirmation(
  store: CandidateStore,
  candidateId: string,
  entry: ProfileChangeEntry,
  revertedAt: string,
): void {
  const ids = entry.factStates.map((state) => state.memoryId);
  const current = store.profileChangeLog.readFactStates(candidateId, ids);
  const untouched =
    current.length === ids.length &&
    current.every(
      (state) => state.status === 'confirmed' && state.confidence === CANDIDATE_CONFIRMED,
    );
  if (!untouched) throw new ProfileChangeConflictError();
  store.profileChangeLog.writeFactStates(candidateId, entry.factStates, revertedAt);
}

function revertValue(store: CandidateStore, candidateId: string, entry: ProfileChangeEntry): void {
  const snapshot = store.getSnapshot(candidateId);
  const draft = snapshot.resume?.draft ?? EMPTY_RESUME_DRAFT;
  if (currentProfileValue(draft, entry.section, entry.itemId) !== entry.applied) {
    throw new ProfileChangeConflictError();
  }
  const reverted = withProfileValue(draft, entry.section, entry.itemId, entry.previous);
  const projection = buildResumeStudioProjection({ ...reverted, evidence: snapshot.memory });
  store.saveResumeDraft(candidateId, reverted, projection.evidenceSnapshot);
}

function confirmed(state: FactTrustState): FactTrustState {
  return { ...state, status: 'confirmed', confidence: CANDIDATE_CONFIRMED };
}
