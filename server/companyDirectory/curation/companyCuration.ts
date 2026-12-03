import type { DatabaseSync } from 'node:sqlite';
import {
  CurationError,
  editCompanyFields,
  revertFieldEdit,
  type Actor,
  type CompanyPatch,
  type FieldChange,
  type RevertedEdit,
} from './companyFields';
import {
  addLink,
  removeLink,
  revertLinkEdit,
  transaction,
  updateLinkFlags,
  type LinkRef,
  type NewLink,
} from './linkEdits';
import { applyCurationLayer } from './curationSchema';
import { mergeCompanies, revertMerge } from './companyMerge';
import {
  enqueueReview,
  logReview,
  ownerVerdict,
  readReview,
  type ReviewView,
} from '../readingRules/reviewStore';

/**
 * B817 stage 2: one entry point for every admin edit of a company. Routes
 * validate and check addresses (async); this class writes (sync, one
 * transaction per edit) and tells the background queues what to do next.
 */
export interface CurationHooks {
  /** A link was added, changed or switched on: read it on the next pass. */
  readonly linkChanged?: (companyKey: string, link: LinkRef, polled: boolean) => void;
  /** Links or company state changed: reconcile which vacancies are shown (hide and un-hide). */
  readonly visibilityChanged?: (companyKey: string, sourceId: string | null) => void;
  /** The name changed: apply it to collected vacancies and move candidate data. */
  readonly renamed?: (companyKey: string, change: FieldChange) => void;
  /** A rename was reverted: give candidate data back and apply the old name again. Runs in the revert's transaction. */
  readonly renameReverted?: (companyKey: string, original: RevertedEdit) => void;
}

export class CompanyCuration {
  constructor(
    private readonly db: DatabaseSync,
    private readonly hooks: CurationHooks = {},
    private readonly now: () => number = Date.now,
  ) {
    applyCurationLayer(db);
  }

  editFields(key: string, patch: CompanyPatch, actor: Actor): FieldChange[] {
    const changes = editCompanyFields(this.db, key, patch, actor, this.now(), (c) =>
      this.hooks.renamed?.(key, c),
    );
    if (changes.some((c) => c.field === 'status')) this.hooks.visibilityChanged?.(key, null);
    return changes;
  }

  addLink(key: string, link: NewLink, actor: Actor): LinkRef & { editId: number } {
    const ref = addLink(this.db, key, link, actor, this.now());
    this.hooks.linkChanged?.(key, ref, link.polled);
    return ref;
  }

  setLink(
    key: string,
    placementId: string,
    change: { polled?: boolean; comment?: string | null },
    actor: Actor,
  ): number {
    const { editId, sourceId } = updateLinkFlags(
      this.db,
      key,
      placementId,
      change,
      actor,
      this.now(),
    );
    if (change.polled === true) this.hooks.linkChanged?.(key, { placementId, sourceId }, true);
    if (change.polled !== undefined) this.hooks.visibilityChanged?.(key, sourceId);
    return editId;
  }

  /** New address for an existing link: the old one is rejected, the new one starts a fresh read. */
  replaceLink(
    key: string,
    placementId: string,
    link: NewLink,
    actor: Actor,
  ): LinkRef & { editId: number } {
    // One transaction: a refused new address must not cost the admin the working link.
    const { removed, ref } = transaction(this.db, () => ({
      removed: removeLink(this.db, key, placementId, actor, this.now()),
      ref: addLink(this.db, key, link, actor, this.now()),
    }));
    this.hooks.visibilityChanged?.(key, removed.sourceId);
    this.hooks.linkChanged?.(key, ref, link.polled);
    return ref;
  }

  removeLink(key: string, placementId: string, actor: Actor): number {
    const { editId, sourceId } = removeLink(this.db, key, placementId, actor, this.now());
    this.hooks.visibilityChanged?.(key, sourceId);
    return editId;
  }

  /** B817 stage 3: `source` becomes part of `target`; reversible. */
  merge(sourceKey: string, targetKey: string, actor: Actor): { editId: number } {
    return mergeCompanies(this.db, this.hooks, sourceKey, targetKey, actor, this.now());
  }

  /** Persistent on/off of one source (the admin's «выключить»): the worker reads it from the database. */
  setSourceSwitch(sourceId: string, enabled: boolean, actor: Actor): void {
    this.db
      .prepare(
        `INSERT INTO vacancy_source_switch (source_id, polled, actor, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(source_id) DO UPDATE SET polled = excluded.polled, actor = excluded.actor, updated_at = excluded.updated_at`,
      )
      .run(sourceId, enabled ? 1 : 0, actor.name, this.now());
    this.hooks.visibilityChanged?.('', sourceId);
    if (enabled) this.hooks.linkChanged?.('', { placementId: '', sourceId }, true);
  }

  /** B817 stage 4: the placement's source, only for a link the platform reads as a page. */
  private reviewSource(key: string, placementId: string): string {
    const row = this.db
      .prepare(
        'SELECT source_id, type FROM company_placement WHERE placement_id = ? AND company_key = ?',
      )
      .get(placementId, key) as { source_id: string | null; type: string } | undefined;
    if (!row) throw new CurationError('not_found', 'Ссылка не найдена.');
    if (!row.source_id || !['employer_site', 'other'].includes(row.type))
      throw new CurationError(
        'bad_request',
        'Разбор доступен для страниц вакансий, которые платформа читает.',
      );
    return row.source_id;
  }

  /** «Отдать на разбор»: the link joins the queue with the owner's comment. */
  handOverForReview(key: string, placementId: string, comment: string | null): void {
    const sourceId = this.reviewSource(key, placementId);
    transaction(this.db, () => {
      enqueueReview(this.db, {
        sourceId,
        companyKey: key,
        origin: 'owner',
        comment,
        now: this.now(),
      });
    });
  }

  reviewOf(key: string, placementId: string): ReviewView {
    return readReview(this.db, this.reviewSource(key, placementId));
  }

  answerReview(
    key: string,
    placementId: string,
    verdict: 'right' | 'wrong',
    comment: string | null,
  ): void {
    const sourceId = this.reviewSource(key, placementId);
    const done = transaction(this.db, () =>
      ownerVerdict(this.db, sourceId, verdict, comment, this.now()),
    );
    if (!done)
      throw new CurationError(
        'conflict',
        'Для этой ссылки нет правила, на которое можно ответить.',
      );
    logReview(this.db, sourceId, 'answered', verdict, this.now());
  }

  revert(key: string, editId: number, actor: Actor): void {
    const row = this.db
      .prepare('SELECT company_key, kind FROM company_edit_log WHERE edit_id = ?')
      .get(editId) as { company_key: string; kind: string } | undefined;
    if (!row || row.company_key !== key) throw new CurationError('not_found', 'Правка не найдена.');
    if (row.kind === 'merge') {
      revertMerge(this.db, this.hooks, key, editId, actor, this.now());
      return;
    }
    if (row.kind.startsWith('link_')) {
      revertLinkEdit(this.db, editId, actor, this.now());
      this.hooks.visibilityChanged?.(key, null);
      this.hooks.linkChanged?.(key, { placementId: '', sourceId: null }, true);
      return;
    }
    const change = revertFieldEdit(this.db, editId, actor, this.now(), (original) => {
      if (original.field === 'company_name' && original.kind === 'field')
        this.hooks.renameReverted?.(key, original);
    });
    if (change.field === 'status') this.hooks.visibilityChanged?.(key, null);
  }
}
