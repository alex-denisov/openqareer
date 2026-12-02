#!/usr/bin/env node
// B-H0: состав входа и выхода консультанта по последним ходам. Только чтение: база открывается
// readOnly, ни одна строка не пишется, текста реплик в отчёте нет.
// Запуск: node scripts/measure-coach-input.mjs --db /путь/к/базе.sqlite [--turns 200]
import { DatabaseSync } from 'node:sqlite';
import { renderReport, summarizeJournal, summarizeTurns } from './measure-coach-input-lib.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : args[at + 1];
};
const path = option('db', process.env.OPENQAREER_DATABASE_PATH);
const limit = Number(option('turns', '200'));
if (!path || !Number.isInteger(limit) || limit < 1) {
  process.stderr.write('usage: measure-coach-input.mjs --db <sqlite file> [--turns 200]\n');
  process.exit(2);
}

const db = new DatabaseSync(path, { readOnly: true });
db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000;');
const hasTable = (name) =>
  Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));

const turns = db
  .prepare(
    `SELECT phase, input_tokens, output_tokens FROM turns
     WHERE status='completed' ORDER BY created_at DESC LIMIT ?`,
  )
  .all(limit);
const journalRows = hasTable('coach_call_metrics')
  ? db
      .prepare(
        `SELECT turn_key, created_at, role, split, phase, outcome, blocks_json, estimated_tokens,
                input_tokens, output_tokens, cached_input_tokens, reasoning_tokens,
                attempts_json, schema_in_input
         FROM coach_call_metrics WHERE created_at >= datetime('now','-30 days')`,
      )
      .all()
  : [];
db.close();

process.stdout.write(
  `${renderReport({ turns: summarizeTurns(turns), journal: summarizeJournal(journalRows, limit) })}\n`,
);
