import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { CoachCallRecord } from '../providers/meteredCoachProvider';
import { MIGRATION_COACH_CALL_METRICS } from './coachCallMetricsSchema';
import { openCoachCallJournal } from './sqliteCoachCallJournal';

const row: CoachCallRecord = {
  turnKey: 'abcd1234abcd1234',
  role: 'career_consultant',
  split: 'reply',
  purpose: null,
  phase: 'discovery',
  outcome: 'ok',
  provider: 'openrouter',
  model: 'm',
  schemaName: 'career_coach_turn',
  schemaInInput: false,
  blocks: { instructions: 5_400, conversation: 900 },
  unknownKeys: [],
  estimatedTokens: 6_300,
  inputTokens: 7_000,
  outputTokens: 800,
  cachedInputTokens: 5_000,
  reasoningTokens: 300,
  costUsd: 0.001,
  attempts: [
    { provider: 'openrouter', model: 'a', status: 'failed', code: 'provider_output_invalid' },
    { provider: 'openrouter', model: 'b', status: 'succeeded', code: null },
  ],
  durationMs: 4_200,
};
const freshDatabase = () => {
  const path = join(mkdtempSync(join(tmpdir(), 'coach-journal-')), 'db.sqlite');
  const db = new DatabaseSync(path);
  db.exec(MIGRATION_COACH_CALL_METRICS);
  db.close();
  return path;
};

describe('coach call journal (B-H0)', () => {
  it('stores block sizes, usage and every attempt, with no text column at all', () => {
    const path = freshDatabase();
    const journal = openCoachCallJournal(path);
    journal.record(row);
    journal.close();

    const read = new DatabaseSync(path, { readOnly: true });
    const stored = read.prepare('SELECT * FROM coach_call_metrics').get() as Record<string, unknown>;
    expect(stored).toMatchObject({
      role: 'career_consultant',
      split: 'reply',
      schema_name: 'career_coach_turn',
      schema_in_input: 0,
      cached_input_tokens: 5_000,
      reasoning_tokens: 300,
    });
    expect(JSON.parse(stored.attempts_json as string)).toHaveLength(2);
    expect(Object.keys(stored).filter((name) => /text|body|content|cipher/u.test(name))).toEqual([]);
  });

  it('drops rows older than the retention window at start', () => {
    const path = freshDatabase();
    const setup = new DatabaseSync(path);
    const insert = setup.prepare(
      "INSERT INTO coach_call_metrics(id, created_at, role, phase, outcome, blocks_json, estimated_tokens, duration_ms) VALUES(?, ?, 'r', 'p', 'ok', '{}', 1, 1)",
    );
    insert.run('old', '2026-01-01T00:00:00.000Z');
    insert.run('new', new Date().toISOString());
    setup.close();

    openCoachCallJournal(path).close();

    const read = new DatabaseSync(path, { readOnly: true });
    expect(read.prepare('SELECT id FROM coach_call_metrics').all()).toEqual([{ id: 'new' }]);
  });

  it('never stops the server from starting: an unusable database gives a silent journal', () => {
    const journal = openCoachCallJournal(join(mkdtempSync(join(tmpdir(), 'coach-journal-')), 'no-table.sqlite'));
    expect(() => journal.record(row)).not.toThrow();
    expect(() => journal.close()).not.toThrow();
  });
});
