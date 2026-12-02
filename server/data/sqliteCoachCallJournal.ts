import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { CoachCallRecord } from '../providers/meteredCoachProvider';

/**
 * Журнал состава входа консультанта (H0): по строке на вызов роли. Размеры блоков и
 * счётчики `usage`, без содержания хода и без идентификатора кандидата.
 */
export class SqliteCoachCallJournal {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(
      `PRAGMA busy_timeout=5000;
       CREATE TABLE IF NOT EXISTS coach_call_metrics(
         id TEXT PRIMARY KEY, created_at TEXT NOT NULL, turn_key TEXT,
         role TEXT NOT NULL, split TEXT, purpose TEXT, phase TEXT NOT NULL,
         outcome TEXT NOT NULL, provider TEXT, model TEXT,
         blocks_json TEXT NOT NULL, estimated_tokens INTEGER NOT NULL,
         input_tokens INTEGER, output_tokens INTEGER,
         cached_input_tokens INTEGER, reasoning_tokens INTEGER,
         cost_usd REAL, duration_ms INTEGER NOT NULL
       );
       CREATE INDEX IF NOT EXISTS coach_call_metrics_created ON coach_call_metrics(created_at);
       CREATE INDEX IF NOT EXISTS coach_call_metrics_turn ON coach_call_metrics(turn_key);`,
    );
  }

  record = (row: CoachCallRecord): void => {
    this.db
      .prepare(
        `INSERT INTO coach_call_metrics VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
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
        JSON.stringify(row.blocks),
        row.estimatedTokens,
        row.inputTokens,
        row.outputTokens,
        row.cachedInputTokens,
        row.reasoningTokens,
        row.costUsd,
        row.durationMs,
      );
  };

  close(): void {
    this.db.close();
  }
}
