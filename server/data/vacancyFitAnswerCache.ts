import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { SealedText } from './sealedText';
import { addLateColumns } from './sqliteLateColumn';

/** The exact request a fit call sends: the cache is keyed by these bytes and nothing else. */
export interface FitModelRequest {
  readonly prefix: string;
  readonly input: string;
}

/** What an answer was given for: the question without facts (digest) and each fact's digest (02.12). */
export interface FitAnswerLineage {
  /** Digest of instructions + requirements. */
  readonly question: string;
  /** Digest of the instructions alone: tells a version change from a requirements change. */
  readonly head: string;
  readonly facts: Readonly<Record<string, string>>;
}

/**
 * B-fit-answers (01.12): the model's raw answer to one exact fit request, sealed.
 *
 * The fit cache key also holds gates, confirmed facts and the profile context. Those are applied by
 * code (`evaluateVacancyFit`) after the model answers, yet each change of them re-asked the model
 * for the whole list: 15 calls per vacancy for the most active candidate on prod. With this table
 * a job whose request bytes did not change gets the stored answer and is re-evaluated in code.
 * Temperature is 0, so the stored answer stands for the one the model would give again.
 */
export class VacancyFitAnswerCache {
  constructor(
    private readonly database: DatabaseSync,
    private readonly sealedText: SealedText,
  ) {
    database.exec(`CREATE TABLE IF NOT EXISTS vacancy_fit_answers (
      answer_key TEXT PRIMARY KEY, candidate_key TEXT NOT NULL, vacancy_key TEXT NOT NULL,
      answer_cipher TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS vacancy_fit_answers_candidate ON vacancy_fit_answers(candidate_key);
    CREATE INDEX IF NOT EXISTS vacancy_fit_answers_vacancy ON vacancy_fit_answers(vacancy_key);`);
    // 02.12: additive, idempotent and race-safe (server and worker open the store together). No new
    // index: a vacancy has a few rows, the vacancy_key index already finds them.
    addLateColumns(database, 'vacancy_fit_answers', [['head_key', 'TEXT'], ['facts_cipher', 'TEXT']]);
  }

  /** Lineages that could not be read since start: the pair was asked again instead (02.12). */
  private unreadable = 0;

  /** How many lineages failed to open since start. */
  unreadableCount(): number {
    return this.unreadable;
  }

  private sealLineage(key: string, lineage: FitAnswerLineage): string {
    return this.sealedText.seal(JSON.stringify({ question: lineage.question, head: lineage.head, facts: lineage.facts }), `vacancy-fit-facts:${key}`);
  }

  private headKey(candidateId: string, question: string): string {
    return this.sealedText.indexToken(`vacancy-fit-answer-question:${candidateId}`, question);
  }

  /** The newest answer to the same question (instructions + requirements) with the facts it was given for. */
  latest(candidateId: string, vacancyId: string, question: string): { answer: string; facts: Readonly<Record<string, string>> } | undefined {
    const row = this.database
      .prepare('SELECT answer_key, answer_cipher, facts_cipher FROM vacancy_fit_answers WHERE vacancy_key=? AND head_key=? AND facts_cipher IS NOT NULL ORDER BY updated_at DESC LIMIT 1')
      .get(this.vacancyKey(candidateId, vacancyId), this.headKey(candidateId, question)) as { answer_key: string; answer_cipher: string; facts_cipher: string } | undefined;
    if (!row) return undefined;
    try {
      return {
        answer: this.sealedText.open(row.answer_cipher, `vacancy-fit-answer:${row.answer_key}`),
        facts: (JSON.parse(this.sealedText.open(row.facts_cipher, `vacancy-fit-facts:${row.answer_key}`)) as FitAnswerLineage).facts,
      };
    } catch {
      this.unreadable += 1;
      return undefined;
    }
  }

  /**
   * What the newest answer of this vacancy was asked: `none` (no answer), `legacy` (answers without
   * lineage), or its instruction and question digests. Feeds the reason counter only.
   */
  newest(candidateId: string, vacancyId: string): 'none' | 'legacy' | 'unreadable' | { readonly question: string; readonly head: string } {
    const vacancyKey = this.vacancyKey(candidateId, vacancyId);
    const row = this.database
      .prepare('SELECT answer_key, facts_cipher FROM vacancy_fit_answers WHERE vacancy_key=? AND facts_cipher IS NOT NULL ORDER BY updated_at DESC LIMIT 1')
      .get(vacancyKey) as { answer_key: string; facts_cipher: string } | undefined;
    if (!row) return this.database.prepare('SELECT 1 FROM vacancy_fit_answers WHERE vacancy_key=? LIMIT 1').get(vacancyKey) ? 'legacy' : 'none';
    try {
      const { question, head } = JSON.parse(this.sealedText.open(row.facts_cipher, `vacancy-fit-facts:${row.answer_key}`)) as FitAnswerLineage;
      return { question, head };
    } catch {
      return 'unreadable';
    }
  }

  /** A cheap read: true only for a row stored before lineage existed (exact hits stay pure reads otherwise). */
  needsBackfill(candidateId: string, request: FitModelRequest): boolean {
    return Boolean(this.database.prepare('SELECT 1 FROM vacancy_fit_answers WHERE answer_key=? AND head_key IS NULL').get(this.answerKey(candidateId, request)));
  }

  /** An answer stored before lineage existed gets it when the same request is read again; a write, so the caller holds the brief lock. */
  backfill(candidateId: string, request: FitModelRequest, lineage: FitAnswerLineage): void {
    const key = this.answerKey(candidateId, request);
    this.database
      .prepare('UPDATE vacancy_fit_answers SET head_key=?, facts_cipher=? WHERE answer_key=? AND head_key IS NULL')
      .run(this.headKey(candidateId, lineage.question), this.sealLineage(key, lineage), key);
  }

  private answerKey(candidateId: string, request: FitModelRequest): string {
    const digest = createHash('sha256').update(request.prefix).update('\0').update(request.input).digest('hex');
    return this.sealedText.indexToken(`vacancy-fit-answer:${candidateId}`, digest);
  }

  private candidateKey(candidateId: string): string {
    return this.sealedText.indexToken('vacancy-fit-answer-candidate', candidateId);
  }

  private vacancyKey(candidateId: string, vacancyId: string): string {
    return this.sealedText.indexToken(`vacancy-fit-answer-vacancy:${candidateId}`, vacancyId);
  }

  /** The stored answer, or undefined when absent or unreadable (a broken row is re-asked, not trusted). */
  get(candidateId: string, request: FitModelRequest): string | undefined {
    const key = this.answerKey(candidateId, request);
    const row = this.database.prepare('SELECT answer_cipher FROM vacancy_fit_answers WHERE answer_key=?').get(key) as
      | { answer_cipher: string }
      | undefined;
    if (!row) return undefined;
    try {
      return this.sealedText.open(row.answer_cipher, `vacancy-fit-answer:${key}`);
    } catch {
      return undefined;
    }
  }

  put(candidateId: string, vacancyId: string, request: FitModelRequest, answer: string, now = new Date().toISOString(), lineage?: FitAnswerLineage): void {
    const key = this.answerKey(candidateId, request);
    // One row per (vacancy, question): the newer answer replaces the older ones, so storage does not
    // grow with every profile edit (02.12).
    if (lineage) this.database.prepare('DELETE FROM vacancy_fit_answers WHERE vacancy_key=? AND head_key=? AND answer_key<>?').run(this.vacancyKey(candidateId, vacancyId), this.headKey(candidateId, lineage.question), key);
    this.database
      .prepare(`INSERT INTO vacancy_fit_answers(answer_key,candidate_key,vacancy_key,answer_cipher,updated_at,head_key,facts_cipher) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(answer_key) DO UPDATE SET answer_cipher=excluded.answer_cipher,updated_at=excluded.updated_at,head_key=excluded.head_key,facts_cipher=excluded.facts_cipher`)
      .run(key, this.candidateKey(candidateId), this.vacancyKey(candidateId, vacancyId), this.sealedText.seal(answer, `vacancy-fit-answer:${key}`), now,
        lineage ? this.headKey(candidateId, lineage.question) : null, lineage ? this.sealLineage(key, lineage) : null);
  }

  forgetVacancy(candidateId: string, vacancyId: string): number {
    return Number(this.database.prepare('DELETE FROM vacancy_fit_answers WHERE vacancy_key=?').run(this.vacancyKey(candidateId, vacancyId)).changes);
  }

  deleteCandidate(candidateId: string): void {
    this.database.prepare('DELETE FROM vacancy_fit_answers WHERE candidate_key=?').run(this.candidateKey(candidateId));
  }
}
