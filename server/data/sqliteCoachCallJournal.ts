import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { CoachCallRecord } from '../providers/meteredCoachProvider';

/** Замер идёт по последним ходам: старше строки не нужны. */
export const COACH_CALL_JOURNAL_RETENTION_DAYS = 45;
/** Журнал не держит ход: при блокировке базы дольше этого строка теряется. */
const BUSY_TIMEOUT_MS = 250;

export interface CoachCallJournal {
  readonly record: (row: CoachCallRecord) => void;
  readonly close: () => void;
}

const NO_JOURNAL: CoachCallJournal = { record: () => undefined, close: () => undefined };

/**
 * Журнал состава входа консультанта (H0): по строке на вызов роли, без содержания хода и
 * без id кандидата. Таблицу создаёт миграция `MIGRATION_COACH_CALL_METRICS`.
 */
class SqliteCoachCallJournal implements CoachCallJournal {
  private readonly db: DatabaseSync;

  constructor(path: string, now: () => number) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=${BUSY_TIMEOUT_MS}`);
    const cutoff = new Date(now() - COACH_CALL_JOURNAL_RETENTION_DAYS * 86_400_000).toISOString();
    this.db.prepare('DELETE FROM coach_call_metrics WHERE created_at < ?').run(cutoff);
  }

  record = (row: CoachCallRecord): void => {
    this.db
      .prepare(`INSERT INTO coach_call_metrics VALUES(${Array(22).fill('?').join(',')})`)
      .run(
        randomUUID(),
        new Date().toISOString(),
        row.turnKey,
        row.role,
        row.split,
        row.purpose,
        row.phase,
        row.outcome,
        row.provider,
        row.model,
        row.schemaName,
        row.schemaInInput === null ? null : row.schemaInInput ? 1 : 0,
        JSON.stringify(row.blocks),
        row.unknownKeys.length ? row.unknownKeys.join(',') : null,
        row.estimatedTokens,
        row.inputTokens,
        row.outputTokens,
        row.cachedInputTokens,
        row.reasoningTokens,
        row.costUsd,
        JSON.stringify(row.attempts),
        row.durationMs,
      );
  };

  close = (): void => this.db.close();
}

/** Журнал не должен мешать запуску: любая ошибка открытия даёт пустой журнал и строку в stderr. */
export function openCoachCallJournal(path: string, now: () => number = Date.now): CoachCallJournal {
  try {
    return new SqliteCoachCallJournal(path, now);
  } catch (error) {
    process.stderr.write(
      `${JSON.stringify({ level: 40, time: Date.now(), msg: 'coach-call-journal-unavailable', error: error instanceof Error ? error.message : 'unknown' })}\n`,
    );
    return NO_JOURNAL;
  }
}
