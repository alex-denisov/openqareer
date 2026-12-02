import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { SqliteCoachCallJournal } from './sqliteCoachCallJournal';

describe('SqliteCoachCallJournal (B-H0)', () => {
  it('stores block sizes and usage, with no text column at all', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'coach-journal-')), 'db.sqlite');
    const journal = new SqliteCoachCallJournal(path);
    journal.record({
      turnKey: 'abcd1234abcd1234',
      role: 'career_consultant',
      split: 'reply',
      purpose: null,
      phase: 'discovery',
      outcome: 'ok',
      provider: 'openrouter',
      model: 'm',
      blocks: { instructions: 5_400, conversation: 900 },
      estimatedTokens: 6_300,
      inputTokens: 7_000,
      outputTokens: 800,
      cachedInputTokens: 5_000,
      reasoningTokens: 300,
      costUsd: 0.001,
      durationMs: 4_200,
    });
    journal.close();

    const read = new DatabaseSync(path, { readOnly: true });
    const row = read.prepare('SELECT * FROM coach_call_metrics').get() as Record<string, unknown>;
    expect(row).toMatchObject({
      role: 'career_consultant',
      split: 'reply',
      cached_input_tokens: 5_000,
      reasoning_tokens: 300,
      input_tokens: 7_000,
    });
    expect(JSON.parse(row.blocks_json as string)).toEqual({ instructions: 5_400, conversation: 900 });
    expect(Object.keys(row).filter((name) => /text|body|content|cipher/u.test(name))).toEqual([]);
  });
});
