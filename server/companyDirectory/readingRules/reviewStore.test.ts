import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { applyCurationLayer } from '../curation/curationSchema';
import {
  DEGRADE_AFTER,
  MAX_ATTEMPTS,
  claimNextReview,
  enqueueReview,
  failAttempt,
  finishReview,
  noteRuleRun,
  ownerVerdict,
  readActiveRule,
  readReview,
  saveRule,
} from './reviewStore';
import { parseRule } from './ruleTypes';

const rule = parseRule({ kind: 'html_list', pageUrl: 'https://a.ru/jobs', hrefPrefix: '/jobs/' })!;
const check = {
  verdict: 'working' as const,
  reason: 'ok',
  vacancies: 3,
  samples: [],
  checkedAt: 1,
};

function fresh(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(
    'CREATE TABLE company_directory (company_key TEXT PRIMARY KEY, company_name TEXT, website_url TEXT, careers_url TEXT, linkedin_url TEXT, linkedin_org_id TEXT, status TEXT, geo TEXT, industry TEXT, domain_group TEXT, notes TEXT)',
  );
  applyCurationLayer(db);
  return db;
}

describe('B817 stage 4: review queue', () => {
  it('queues, claims, limits attempts and says why it failed', () => {
    const db = fresh();
    enqueueReview(db, {
      sourceId: 's1',
      companyKey: 'a',
      origin: 'owner',
      comment: 'вакансии внизу',
      now: 1,
    });
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      expect(claimNextReview(db, 10 + i)?.sourceId).toBe('s1');
      failAttempt(db, 's1', 'страница не открылась', 20 + i);
    }
    expect(claimNextReview(db, 100)).toBeNull();
    const view = readReview(db, 's1');
    expect(view.queue).toMatchObject({
      state: 'failed',
      lastReason: 'страница не открылась',
      comment: 'вакансии внизу',
    });
    expect(view.log.map((l) => l.kind)).toContain('failed');
  });

  it('owner first, stale claim is taken back', () => {
    const db = fresh();
    enqueueReview(db, { sourceId: 'auto', companyKey: 'a', origin: 'auto', now: 1 });
    enqueueReview(db, { sourceId: 'own', companyKey: 'b', origin: 'owner', now: 2 });
    expect(claimNextReview(db, 5)?.sourceId).toBe('own');
    expect(claimNextReview(db, 6)?.sourceId).toBe('auto');
    expect(claimNextReview(db, 7 + 31 * 60_000)?.sourceId).toBe('own');
  });

  it('«неверно» puts the link back with the comment and switches the rule off', () => {
    const db = fresh();
    enqueueReview(db, { sourceId: 's', companyKey: 'a', origin: 'auto', now: 1 });
    saveRule(db, {
      sourceId: 's',
      companyKey: 'a',
      rule,
      status: 'active',
      check,
      by: 'agent',
      now: 2,
    });
    finishReview(db, 's', 'done', null, 2);
    expect(readActiveRule(db, 's')).not.toBeNull();
    expect(ownerVerdict(db, 's', 'wrong', 'берёт не те ссылки', 3)).toBe(true);
    expect(readActiveRule(db, 's')).toBeNull();
    expect(readReview(db, 's').queue).toMatchObject({
      state: 'queued',
      origin: 'owner',
      comment: 'берёт не те ссылки',
      attempts: 0,
    });
  });

  it('«верно» confirms; no rule means nothing to answer', () => {
    const db = fresh();
    expect(ownerVerdict(db, 'none', 'right', null, 1)).toBe(false);
    enqueueReview(db, { sourceId: 's', companyKey: 'a', origin: 'auto', now: 1 });
    saveRule(db, {
      sourceId: 's',
      companyKey: 'a',
      rule,
      status: 'active',
      check,
      by: 'agent',
      now: 2,
    });
    expect(ownerVerdict(db, 's', 'right', null, 3)).toBe(true);
    expect(readReview(db, 's').queue?.state).toBe('confirmed');
  });

  it('degrades a rule after repeated empty passes and requeues the link', () => {
    const db = fresh();
    enqueueReview(db, { sourceId: 's', companyKey: 'a', origin: 'auto', now: 1 });
    saveRule(db, {
      sourceId: 's',
      companyKey: 'a',
      rule,
      status: 'active',
      check,
      by: 'agent',
      now: 2,
    });
    finishReview(db, 's', 'confirmed', null, 2);
    let last = 'ok';
    for (let i = 0; i < DEGRADE_AFTER; i += 1)
      last = noteRuleRun(db, 's', { ok: false, reason: 'пусто' }, 10 + i);
    expect(last).toBe('degraded');
    expect(readActiveRule(db, 's')).toBeNull();
    expect(readReview(db, 's').queue).toMatchObject({ state: 'queued', origin: 'auto' });
    expect(noteRuleRun(db, 's', { ok: true, vacancies: 1 }, 20)).toBe('ok');
  });
});
