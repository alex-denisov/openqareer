import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { UnifiedVacancy } from '../domain/unifiedVacancy';
import { SqliteVacancyPoolStore } from './sqliteVacancyPoolStore';

const HH = 'src-hh-search';
const dirs: string[] = [];
const stores: SqliteVacancyPoolStore[] = [];
afterEach(() => {
  stores.splice(0).forEach((store) => store.close());
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

function hh(n: number): UnifiedVacancy {
  const at = new Date(Date.now() - 86_400_000).toISOString();
  const url = `https://hh.ru/vacancy/${n}`;
  return {
    id: `${HH}:${n}`,
    fingerprint: `${HH}:${n}`,
    title: `Роль ${n}`,
    company: `Компания ${n}`,
    description: '',
    requiredSkills: [],
    url,
    provenance: {
      sourceType: 'hh_search',
      sourceId: HH,
      sourceUrl: url,
      observedAt: at,
      externalId: String(n),
    },
    publishedAt: at,
    status: 'active',
  } as UnifiedVacancy;
}

// B702 (прод 30.11): на веб-потоке это чтение стоило до 2,7 с; на файловой базе оно идёт в своём потоке.
it('B702: снятые записи подборки читаются вне веб-потока тем же запросом', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oq-b702-'));
  dirs.push(dir);
  const pool = new SqliteVacancyPoolStore({ databasePath: join(dir, 'pool.db') });
  stores.push(pool);
  pool.mergeSourceSlice(HH, [hh(1), hh(2)]);
  pool.requestSelectionLiveness([`${HH}:1`, `${HH}:2`]);
  pool.markExpired([`${HH}:1`], new Date().toISOString());

  expect([...pool.closedSelection()]).toEqual([`${HH}:1`]);
  expect([...(await pool.closedSelectionAsync())]).toEqual([`${HH}:1`]);
});
