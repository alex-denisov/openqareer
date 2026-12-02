import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SealedText } from './sealedText';
import { applySqliteBusyTimeout } from './sqliteBusyTimeout';

export type CandidateCompanyWantStage = 'want' | 'path' | 'waiting';

export interface CandidateCompanyWant {
  readonly companyKey: string;
  readonly companyName: string;
  readonly nextStep: string | null;
  readonly nextStepDueAt: string | null;
  /** Null means the stage is derived from vacancies and recruiter search. */
  readonly stage: CandidateCompanyWantStage | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface WantRow {
  company_key: string;
  company_name: string;
  next_step_cipher: string | null;
  next_step_due_at: string | null;
  stage: string | null;
  created_at: string;
  updated_at: string;
}

const WANT_COLUMNS =
  'company_key, company_name, next_step_cipher, next_step_due_at, stage, created_at, updated_at';

function parseStage(value: string | null): CandidateCompanyWantStage | null {
  return value === 'want' || value === 'path' || value === 'waiting' ? value : null;
}

/** Associated data of the sealed next step; the company key is part of it (B817 re-seals on rename). */
export function wantAssociatedData(candidateId: string, companyKey: string): string {
  return `candidate-company-want:v1:${candidateId}:${companyKey}`;
}

type RepositoryOptions = DatabaseSync | { databasePath: string; encryptionKey: Buffer };

export class SqliteCandidateCompanyWantsRepository {
  private readonly database: DatabaseSync;
  private readonly sealedText: SealedText;
  private readonly ownsDatabase: boolean;

  constructor(options: RepositoryOptions, encryptionKey?: Buffer) {
    if (options instanceof DatabaseSync) {
      if (!encryptionKey) throw new Error('company wants encryption key is required');
      this.database = options;
      this.sealedText = new SealedText(encryptionKey);
      this.ownsDatabase = false;
    } else {
      if (options.databasePath !== ':memory:') {
        mkdirSync(dirname(options.databasePath), { recursive: true, mode: 0o700 });
      }
      this.database = new DatabaseSync(options.databasePath);
      this.sealedText = new SealedText(options.encryptionKey);
      this.ownsDatabase = true;
      this.database.exec('PRAGMA journal_mode = WAL;');
      applySqliteBusyTimeout(this.database);
    }
    this.database.exec('PRAGMA foreign_keys = ON;');
    const hasCandidates = this.database
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'candidates'")
      .get() !== undefined;
    const candidateReference = hasCandidates ? 'REFERENCES candidates(id) ON DELETE CASCADE' : '';
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS candidate_company_wants (
        candidate_id TEXT NOT NULL ${candidateReference},
        company_key TEXT NOT NULL,
        company_name TEXT NOT NULL,
        next_step_cipher TEXT,
        next_step_due_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (candidate_id, company_key)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS idx_candidate_company_wants_candidate
        ON candidate_company_wants(candidate_id, company_name);
      CREATE TABLE IF NOT EXISTS candidate_company_proposal_dismissals (
        candidate_id TEXT NOT NULL ${candidateReference},
        company_key TEXT NOT NULL,
        dismissed_at TEXT NOT NULL,
        PRIMARY KEY (candidate_id, company_key)
      ) STRICT;
    `);
    const columns = this.database
      .prepare('PRAGMA table_info(candidate_company_wants)')
      .all() as unknown as { name: string }[];
    if (!columns.some((column) => column.name === 'stage')) {
      this.database.exec('ALTER TABLE candidate_company_wants ADD COLUMN stage TEXT');
    }
  }

  list(candidateId: string): CandidateCompanyWant[] {
    const rows = this.database.prepare(`
      SELECT ${WANT_COLUMNS}
      FROM candidate_company_wants WHERE candidate_id = ? ORDER BY company_name COLLATE NOCASE
    `).all(candidateId) as unknown as WantRow[];
    return rows.map((row) => this.toWant(candidateId, row));
  }

  get(candidateId: string, companyKey: string): CandidateCompanyWant | null {
    const row = this.database.prepare(`
      SELECT ${WANT_COLUMNS}
      FROM candidate_company_wants WHERE candidate_id = ? AND company_key = ?
    `).get(candidateId, companyKey) as WantRow | undefined;
    return row ? this.toWant(candidateId, row) : null;
  }

  setWanted(
    candidateId: string,
    companyKey: string,
    companyName: string,
    now = new Date().toISOString(),
  ): CandidateCompanyWant {
    this.database.prepare(`
      INSERT INTO candidate_company_wants
        (candidate_id, company_key, company_name, next_step_cipher, next_step_due_at, created_at, updated_at)
      VALUES (?, ?, ?, NULL, NULL, ?, ?)
      ON CONFLICT(candidate_id, company_key) DO UPDATE SET
        company_name = excluded.company_name, updated_at = excluded.updated_at
    `).run(candidateId, companyKey, companyName, now, now);
    return this.get(candidateId, companyKey)!;
  }

  /** Массовое «Хочу» (B422): одна транзакция; уже добавленные не трогаются. */
  setManyWanted(
    candidateId: string,
    companies: readonly { readonly companyKey: string; readonly companyName: string }[],
    now = new Date().toISOString(),
  ): { added: number; alreadyWanted: number } {
    const insert = this.database.prepare(`
      INSERT INTO candidate_company_wants
        (candidate_id, company_key, company_name, next_step_cipher, next_step_due_at, created_at, updated_at)
      VALUES (?, ?, ?, NULL, NULL, ?, ?)
      ON CONFLICT(candidate_id, company_key) DO NOTHING
    `);
    let added = 0;
    this.database.exec('BEGIN IMMEDIATE');
    try {
      for (const { companyKey, companyName } of companies) {
        added += Number(insert.run(candidateId, companyKey, companyName, now, now).changes);
      }
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
    return { added, alreadyWanted: companies.length - added };
  }

  setNextStep(
    candidateId: string,
    companyKey: string,
    nextStep: string | null,
    dueAt: string | null,
    now = new Date().toISOString(),
  ): CandidateCompanyWant | null {
    const sealed = nextStep?.trim()
      ? this.sealedText.seal(nextStep.trim(), this.associatedData(candidateId, companyKey))
      : null;
    const result = this.database.prepare(`
      UPDATE candidate_company_wants
      SET next_step_cipher = ?, next_step_due_at = ?, updated_at = ?
      WHERE candidate_id = ? AND company_key = ?
    `).run(sealed, sealed ? dueAt : null, now, candidateId, companyKey);
    return Number(result.changes) === 1 ? this.get(candidateId, companyKey) : null;
  }

  /** B439: «Не сейчас» on the consultant's contact proposal survives reloads. */
  dismissContactProposal(
    candidateId: string,
    companyKey: string,
    now = new Date().toISOString(),
  ): void {
    this.database.prepare(`
      INSERT INTO candidate_company_proposal_dismissals (candidate_id, company_key, dismissed_at)
      VALUES (?, ?, ?)
      ON CONFLICT(candidate_id, company_key) DO UPDATE SET dismissed_at = excluded.dismissed_at
    `).run(candidateId, companyKey, now);
  }

  listDismissedContactProposals(candidateId: string): ReadonlySet<string> {
    const rows = this.database.prepare(
      'SELECT company_key FROM candidate_company_proposal_dismissals WHERE candidate_id = ?',
    ).all(candidateId) as unknown as { company_key: string }[];
    return new Set(rows.map((row) => row.company_key));
  }

  setStage(
    candidateId: string,
    companyKey: string,
    stage: CandidateCompanyWantStage | null,
    now = new Date().toISOString(),
  ): boolean {
    const result = this.database.prepare(`
      UPDATE candidate_company_wants SET stage = ?, updated_at = ?
      WHERE candidate_id = ? AND company_key = ?
    `).run(stage, now, candidateId, companyKey);
    return Number(result.changes) === 1;
  }

  remove(candidateId: string, companyKey: string): boolean {
    const result = this.database.prepare(
      'DELETE FROM candidate_company_wants WHERE candidate_id = ? AND company_key = ?',
    ).run(candidateId, companyKey);
    return Number(result.changes) === 1;
  }

  close(): void {
    if (this.ownsDatabase) this.database.close();
  }

  private toWant(candidateId: string, row: WantRow): CandidateCompanyWant {
    return {
      companyKey: row.company_key,
      companyName: row.company_name,
      nextStep: row.next_step_cipher
        ? this.sealedText.open(row.next_step_cipher, this.associatedData(candidateId, row.company_key))
        : null,
      nextStepDueAt: row.next_step_cipher ? row.next_step_due_at : null,
      stage: parseStage(row.stage),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private associatedData(candidateId: string, companyKey: string): string {
    return wantAssociatedData(candidateId, companyKey);
  }
}
