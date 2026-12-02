import type { DatabaseSync } from 'node:sqlite';
import { isHintSection, type HintSection } from '../../shared/sectionHints';

/**
 * B594: в каких разделах кабинета подсказка уже показана. Одна строка на
 * кандидата и раздел; пустая до первого показа, поэтому `CREATE TABLE IF NOT
 * EXISTS` ничего не стоит в окне здоровья выката.
 */
export const SECTION_HINTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS candidate_section_hints (
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  section TEXT NOT NULL CHECK (section IN ('today', 'profile', 'career', 'vacancies', 'responses')),
  shown_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, section)
) STRICT;
`;

/** Стадии, с которых отклик считается отправленным. */
const SENT_STAGES = "('applied', 'responded', 'interview', 'offer', 'rejected')";

export class SqliteSectionHintsRepository {
  constructor(private readonly database: DatabaseSync) {
    database.exec(SECTION_HINTS_SCHEMA);
  }

  shown(candidateId: string): HintSection[] {
    const rows = this.database
      .prepare('SELECT section FROM candidate_section_hints WHERE candidate_id = ?')
      .all(candidateId) as { section: string }[];
    return rows.map((row) => row.section).filter(isHintSection);
  }

  /** Повторная отметка ничего не меняет: первое время показа остаётся. */
  markShown(candidateId: string, section: HintSection, at: string): void {
    this.database
      .prepare(
        `INSERT INTO candidate_section_hints (candidate_id, section, shown_at) VALUES (?, ?, ?)
         ON CONFLICT (candidate_id, section) DO NOTHING`,
      )
      .run(candidateId, section, at);
  }

  hasResponses(candidateId: string): boolean {
    if (!this.hasTable('applications')) return false;
    const row = this.database
      .prepare(
        `SELECT 1 AS found FROM applications WHERE candidate_id = ? AND stage IN ${SENT_STAGES} LIMIT 1`,
      )
      .get(candidateId);
    return row !== undefined;
  }

  interviewScheduled(candidateId: string, now: string): boolean {
    if (!this.hasTable('applications') || !this.hasTable('application_interviews')) return false;
    const row = this.database
      .prepare(
        `SELECT 1 AS found FROM application_interviews AS interview
           JOIN applications AS application ON application.id = interview.application_id
          WHERE application.candidate_id = ? AND interview.scheduled_at > ? LIMIT 1`,
      )
      .get(candidateId, now);
    return row !== undefined;
  }

  private hasTable(name: string): boolean {
    return (
      this.database
        .prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(name) !== undefined
    );
  }
}
