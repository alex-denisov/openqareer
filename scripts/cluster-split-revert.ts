/**
 * B752: откат разбиения кластеров по журналу.
 * npx tsx scripts/cluster-split-revert.ts <путь к базе>          только чтение: что в журнале.
 * npx tsx scripts/cluster-split-revert.ts <путь к базе> --apply  откат всех шагов с паузой 2 с.
 * Перед --apply выключить CLUSTER_SPLIT_ENABLED и перезапустить обслуживание.
 */
import { DatabaseSync } from 'node:sqlite';
import { applySqliteBusyTimeout } from '../server/data/sqliteBusyTimeout';
import { revertAllClusterSplit } from '../server/vacancies/clusterSplitRevert';

const PAUSE_MS = 2_000;
const BUSY_TIMEOUT_MS = 30_000;

async function main(argv: readonly string[]): Promise<void> {
  const [path, ...rest] = argv;
  if (!path) throw new Error('usage: cluster-split-revert.ts <db path> [--apply]');
  const apply = rest.includes('--apply');
  const db = new DatabaseSync(path, { readOnly: !apply });
  applySqliteBusyTimeout(db, BUSY_TIMEOUT_MS);
  const journal = db
    .prepare(
      'SELECT count(DISTINCT step_id) AS steps, count(*) AS clusters FROM cluster_split_journal',
    )
    .get();
  process.stdout.write(`${JSON.stringify({ journal, apply })}\n`);
  if (apply) {
    const report = await revertAllClusterSplit(db, {
      pauseMs: PAUSE_MS,
      log: (fields) => process.stdout.write(`${JSON.stringify(fields)}\n`),
    });
    // Куски удалены, курсор стоит перед первым откаченным кластером.
    process.stdout.write(`${JSON.stringify(report)}\n`);
  }
  db.close();
}

await main(process.argv.slice(2));
