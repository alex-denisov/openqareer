/**
 * B817: `node dist/company-cleanup.mjs <mode> [...]` on the host. Modes:
 *   --backup <file>              names + edit layer as NDJSON (reads only)
 *   --report <file>              «было → станет» for the whole directory (reads only)
 *   --apply-safe [--max N] [--skip-keys file]       safe renames in portions through the edit layer
 *   --refresh-proposals          fill the proposal list (writes company_cleanup_proposal only)
 *   --apply-proposals <file>     {"accept":[ids],"reject":[ids]}
 *   --rollback [--dry-run] [--since-edit N] [--limit N]
 * Flags: --portion N --pause-ms N --max-load X. The database path and the data key come from the environment.
 */
import { readFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { CompanyCuration } from './companyCuration';
import { curationQueues } from './curationQueues';
import {
  applyDecisions,
  applySafeBatches,
  defaultRunOptions,
  refreshAll,
  rollbackCleanup,
  writeBackup,
  writeReport,
} from './cleanupRun';

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const has = (name: string): boolean => args.includes(name);
const num = (name: string, fallback: number): number => Number(flag(name) ?? fallback);

const path = process.env.OPENQAREER_DATABASE_PATH;
if (!path) throw new Error('OPENQAREER_DATABASE_PATH is not set');
const readOnly = has('--report') || has('--backup') || (has('--rollback') && has('--dry-run'));
const db = new DatabaseSync(path, readOnly ? { readOnly: true } : {});
db.exec('PRAGMA busy_timeout = 15000;');
const opts = defaultRunOptions({
  portion: num('--portion', 200),
  pauseMs: num('--pause-ms', 1500),
  maxLoad: num('--max-load', 0),
  load: () => loadavg()[0] ?? 0,
  log: (line) => process.stderr.write(`${new Date().toISOString()} ${line}\n`),
});

function curation(): CompanyCuration {
  const raw = process.env.OPENQAREER_DATA_ENCRYPTION_KEY;
  const key = raw ? Buffer.from(raw, 'base64') : null;
  if (!key || key.length !== 32) throw new Error('OPENQAREER_DATA_ENCRYPTION_KEY is missing');
  return new CompanyCuration(db, curationQueues(db, { encryptionKey: key }));
}

const print = (value: unknown): void => {
  process.stdout.write(`${JSON.stringify(value)}\n`);
};

async function main(): Promise<void> {
  if (has('--backup')) return print(writeBackup(db, flag('--backup')!));
  if (has('--report')) return print(writeReport(db, flag('--report')!, opts));
  if (has('--apply-safe'))
    return print(
      await applySafeBatches(
        db,
        curation(),
        opts,
        flag('--after') ?? '',
        num('--max', Infinity),
        new Set(
          flag('--skip-keys')
            ? readFileSync(flag('--skip-keys')!, 'utf8')
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean)
            : [],
        ),
      ),
    );
  if (has('--refresh-proposals')) return print({ added: await refreshAll(db, opts, Date.now()) });
  if (has('--apply-proposals'))
    return print(
      applyDecisions(
        db,
        curation(),
        JSON.parse(readFileSync(flag('--apply-proposals')!, 'utf8')),
        Date.now(),
      ),
    );
  if (has('--rollback'))
    return print(
      rollbackCleanup(db, readOnly ? ({} as CompanyCuration) : curation(), {
        dryRun: has('--dry-run'),
        sinceEditId: num('--since-edit', 0),
        limit: num('--limit', 1_000_000),
      }),
    );
  throw new Error(
    'mode: --backup|--report|--apply-safe|--refresh-proposals|--apply-proposals|--rollback',
  );
}

main().then(
  () => db.close(),
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  },
);
