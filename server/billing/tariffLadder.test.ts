import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { TARIFF_QUOTAS, calendarMonthPeriod } from './tariffQuotas';
import {
  ABUSE_GUARD,
  TARIFF_LADDER,
  consumeLadderUnit,
  consumeLadderUnits,
  recordGuardEvent,
  releaseLadderUnit,
  readLadderUsage,
  readRoleSelectionState,
  recordRoleChange,
  roleLimitFor,
} from './tariffLadder';
import { MIGRATION_TARIFF_LADDER } from './tariffLadderSchema';

const NOW = '2026-12-10T10:00:00.000Z';
const PERIOD = calendarMonthPeriod(NOW);

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION_TARIFF_LADDER);
  return db;
}

describe('лестница тарифов: единая конфигурация', () => {
  it('отклики 2 / 30 / 150 / без лимита, тренировки 0 / 3 / 15 / без лимита', () => {
    expect(TARIFF_QUOTAS.free.applications).toBe(2);
    expect(TARIFF_QUOTAS.basic.applications).toBe(30);
    expect(TARIFF_QUOTAS.pro.applications).toBe(150);
    expect(TARIFF_QUOTAS.max.applications).toBeNull();
    expect(TARIFF_QUOTAS.free.interview_trainings).toBe(0);
    expect(TARIFF_QUOTAS.basic.interview_trainings).toBe(3);
    expect(TARIFF_QUOTAS.pro.interview_trainings).toBe(15);
    expect(TARIFF_QUOTAS.max.interview_trainings).toBeNull();
  });

  it('LinkedIn и автоотклики только на Max', () => {
    expect(TARIFF_QUOTAS.free.linkedin_drafts).toBe(0);
    expect(TARIFF_QUOTAS.basic.linkedin_drafts).toBe(0);
    expect(TARIFF_QUOTAS.pro.linkedin_drafts).toBe(0);
    expect(TARIFF_QUOTAS.pro.auto_applications).toBe(0);
    expect(TARIFF_QUOTAS.max.linkedin_drafts).toBeGreaterThan(0);
  });

  it('роли подбора 1 / 3 / все / все; расчёты подбора 3 000 / 6 000 / без квоты', () => {
    expect(TARIFF_LADDER.roles).toEqual({ free: 1, basic: 3, pro: null, max: null });
    expect(TARIFF_LADDER.fitCalculations).toEqual({ free: 0, basic: 3_000, pro: 6_000, max: null });
    expect(TARIFF_LADDER.manualFitPerMonth).toBe(20);
    expect(roleLimitFor('basic')).toBe(3);
    expect(roleLimitFor('max')).toBeNull();
  });

  it('защита Max от автоматизации: 26 000 расчётов подбора в месяц и 30 откликов в сутки', () => {
    expect(ABUSE_GUARD).toEqual({
      fitCalculationsPerMonth: 26_000,
      applicationsPerDay: 30,
    });
  });
});

describe('счётчики лестницы', () => {
  it('Free: 21-й ручной расчёт отказан, повтор той же вакансии не тратит попытку', () => {
    const db = database();
    for (let index = 0; index < 20; index += 1) {
      const result = consumeLadderUnit(db, 'c1', 'manual_fit', `v${index}`, 20, PERIOD, NOW);
      expect(result.kind).toBe('allowed');
    }
    expect(consumeLadderUnit(db, 'c1', 'manual_fit', 'v0', 20, PERIOD, NOW)).toEqual({
      kind: 'allowed',
      charged: false,
    });
    const refused = consumeLadderUnit(db, 'c1', 'manual_fit', 'v20', 20, PERIOD, NOW);
    expect(refused).toMatchObject({ kind: 'exhausted', used: 20, limit: 20 });
    expect(readLadderUsage(db, 'c1', 'manual_fit', PERIOD)).toBe(20);
  });

  it('без квоты (null) расчёты идут и считаются; смена месяца обнуляет счётчик', () => {
    const db = database();
    expect(consumeLadderUnit(db, 'c1', 'fit_calculation', 'p1', null, PERIOD, NOW).kind).toBe(
      'allowed',
    );
    expect(readLadderUsage(db, 'c1', 'fit_calculation', PERIOD)).toBe(1);
    const next = calendarMonthPeriod('2027-01-02T00:00:00.000Z');
    expect(readLadderUsage(db, 'c1', 'fit_calculation', next)).toBe(0);
  });

  it('квота платных расчётов Standard исчерпывается на 3 000', () => {
    const db = database();
    const insert = db.prepare(
      `INSERT INTO billing_ladder_events (candidate_id, kind, period_started_at, unit_key, created_at)
       VALUES ('c1', 'fit_calculation', ?, ?, ?)`,
    );
    for (let index = 0; index < 3_000; index += 1) insert.run(PERIOD.startedAt, `s${index}`, NOW);
    expect(consumeLadderUnit(db, 'c1', 'fit_calculation', 'new', 3_000, PERIOD, NOW).kind).toBe(
      'exhausted',
    );
  });
});

describe('выбор роли для подбора', () => {
  it('Free: одна роль, смена раз в месяц, дата следующей смены', () => {
    const db = database();
    const first = readRoleSelectionState(db, 'c1', 'free', 1, NOW);
    expect(first).toMatchObject({
      selected: 1,
      max: 1,
      canChange: true,
      changeAvailableFrom: null,
    });
    recordRoleChange(db, 'c1', NOW);
    const locked = readRoleSelectionState(db, 'c1', 'free', 1, '2026-12-20T00:00:00.000Z');
    expect(locked.canChange).toBe(false);
    expect(locked.changeAvailableFrom).toBe('2027-01-01T00:00:00.000Z');
    const unlocked = readRoleSelectionState(db, 'c1', 'free', 1, '2027-01-01T00:00:00.000Z');
    expect(unlocked.canChange).toBe(true);
  });

  it('Standard до 3 ролей без месячной блокировки; Pro и Max — все', () => {
    const db = database();
    recordRoleChange(db, 'c1', NOW);
    expect(readRoleSelectionState(db, 'c1', 'basic', 2, NOW)).toMatchObject({
      selected: 2,
      max: 3,
      canChange: true,
      changeAvailableFrom: null,
    });
    expect(readRoleSelectionState(db, 'c1', 'pro', 7, NOW)).toMatchObject({
      selected: 7,
      max: null,
    });
  });
});

describe('пакетное списание, возврат и защита', () => {
  it('страница пар за одну транзакцию: лишнее сверх квоты не проходит, посчитанная пара проходит', () => {
    const db = database();
    consumeLadderUnit(db, 'c1', 'fit_calculation', 'old', 3, PERIOD, NOW);
    const result = consumeLadderUnits(
      db,
      'c1',
      'fit_calculation',
      ['old', 'a', 'b', 'c'],
      3,
      PERIOD,
      NOW,
    );
    expect([...result.allowed].sort()).toEqual(['a', 'b', 'old']);
    expect(readLadderUsage(db, 'c1', 'fit_calculation', PERIOD)).toBe(3);
  });

  it('возврат единицы освобождает место', () => {
    const db = database();
    consumeLadderUnit(db, 'c1', 'manual_fit', 'v1', 1, PERIOD, NOW);
    releaseLadderUnit(db, 'c1', 'manual_fit', 'v1', PERIOD);
    expect(consumeLadderUnit(db, 'c1', 'manual_fit', 'v2', 1, PERIOD, NOW).kind).toBe('allowed');
  });

  it('занятая база — busy, а не исключение', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'ladder-busy-')), 'busy.db');
    const first = new DatabaseSync(path);
    first.exec(MIGRATION_TARIFF_LADDER);
    const second = new DatabaseSync(path, { timeout: 0 });
    first.exec('BEGIN IMMEDIATE');
    expect(consumeLadderUnit(second, 'c1', 'manual_fit', 'v1', 20, PERIOD, NOW)).toEqual({
      kind: 'busy',
    });
    expect(consumeLadderUnits(second, 'c1', 'manual_fit', ['v1'], 20, PERIOD, NOW).busy).toBe(true);
    expect(releaseLadderUnit(second, 'c1', 'manual_fit', 'v1', PERIOD)).toBe(false);
    expect(recordRoleChange(second, 'c1', NOW)).toBe(false);
    first.exec('ROLLBACK');
    first.close();
    second.close();
  });

  it('журнал защиты пишет кандидата, вид и время без содержимого', () => {
    const db = database();
    recordGuardEvent(db, 'c1', 'applications_per_day', NOW);
    expect(
      db.prepare('SELECT candidate_id, kind, created_at FROM automation_guard_events').all(),
    ).toEqual([{ candidate_id: 'c1', kind: 'applications_per_day', created_at: NOW }]);
  });
});
