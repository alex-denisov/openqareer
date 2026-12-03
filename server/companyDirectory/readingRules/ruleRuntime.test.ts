import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { VacancySourceConfig } from '../../domain/unifiedVacancy';
import { applyCurationLayer } from '../curation/curationSchema';
import { enqueueReview, readReview, saveRule } from './reviewStore';
import { DatabaseRuleRuntime } from './ruleRuntime';
import { parseRule } from './ruleTypes';

const source = {
  id: 's1',
  name: 'A',
  targetUrl: 'https://a.ru/jobs',
  type: 'career_site',
} as VacancySourceConfig;
const rule = parseRule({ kind: 'html_list', pageUrl: 'https://a.ru/jobs', hrefPrefix: '/jobs/' })!;
const page = (body: string) => async () => new Response(body, { status: 200 });
const good =
  '<a href="/jobs/1-qa-engineer">QA Engineer</a><a href="/jobs/2-backend-dev">Backend Developer</a>';

function setup() {
  const path = join(mkdtempSync(join(tmpdir(), 'rules-')), 'db.sqlite');
  const db = new DatabaseSync(path);
  db.exec(
    'CREATE TABLE company_directory (company_key TEXT PRIMARY KEY, company_name TEXT, website_url TEXT, careers_url TEXT, linkedin_url TEXT, linkedin_org_id TEXT, status TEXT, geo TEXT, industry TEXT, domain_group TEXT, notes TEXT)',
  );
  applyCurationLayer(db);
  enqueueReview(db, { sourceId: 's1', companyKey: 'a', origin: 'auto', now: 1 });
  saveRule(db, {
    sourceId: 's1',
    companyKey: 'a',
    rule,
    status: 'active',
    check: { verdict: 'working', reason: '', vacancies: 2, samples: [], checkedAt: 1 },
    by: 'agent',
    now: 1,
  });
  return { path, db };
}
const never = async () => {
  throw new Error('generic must not run');
};

describe('B817 stage 4: crawler runtime', () => {
  it('an active rule reads the link instead of the generic cascade', async () => {
    const { path } = setup();
    const runtime = new DatabaseRuleRuntime(path, {
      io: { fetchImpl: page(good), resolve: async () => true },
    });
    expect(await runtime.read(source, never)).toHaveLength(2);
  });

  it('a rule that stops working marks the link «не разобрана», degrades after two passes, others unaffected', async () => {
    const { path, db } = setup();
    let t = 0;
    const runtime = new DatabaseRuleRuntime(path, {
      now: () => (t += 120_000),
      io: { fetchImpl: page('<p>пусто</p>'), resolve: async () => true },
    });
    await expect(runtime.read(source, never)).rejects.toThrow(/corporate_source_quality_failed/);
    await expect(runtime.read(source, never)).rejects.toThrow(/corporate_source_quality_failed/);
    expect(readReview(db, 's1').queue).toMatchObject({ state: 'queued', origin: 'auto' });
    // degraded: the generic reader is tried; empty result stays «не разобрана»
    await expect(runtime.read(source, async () => [])).rejects.toThrow(
      /corporate_source_quality_failed/,
    );
    // a link without any rule is read as before
    expect(
      await runtime.read({ ...source, id: 'other' } as VacancySourceConfig, async () => []),
    ).toEqual([]);
  });

  it('a network failure is not a degradation', async () => {
    const { path, db } = setup();
    const runtime = new DatabaseRuleRuntime(path, {
      io: { fetchImpl: async () => new Response('', { status: 503 }), resolve: async () => true },
    });
    for (let i = 0; i < 3; i += 1)
      await expect(runtime.read(source, never)).rejects.toThrow(/unreachable/);
    expect(readReview(db, 's1').rule?.status).toBe('active');
  });
});
