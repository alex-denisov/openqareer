import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  CONSULTATION,
  consultationOnFull,
  consultationState,
  consultationWeight,
  readConsultationUsed,
} from './consultationVolume';

const NOW = '2026-12-10T10:00:00.000Z';

describe('объём консультации: конфигурация и состояния', () => {
  it('бюджеты Free 45 / Standard 150 / Pro 600 / Max без счёта', () => {
    expect(CONSULTATION.budgets).toEqual({ free: 45, basic: 150, pro: 600, max: null });
    expect(CONSULTATION.softAt).toBe(0.8);
    expect(CONSULTATION.fullAt).toBe(1);
  });

  it('вес хода = токены хода / токены среднего хода; без данных — один ход', () => {
    expect(consultationWeight(CONSULTATION.averageTurnTokens)).toBe(1);
    expect(consultationWeight(CONSULTATION.averageTurnTokens * 2.5)).toBe(2.5);
    expect(consultationWeight(null)).toBe(1);
    expect(consultationWeight(0)).toBe(1);
  });

  it('границы: 79,9 % — ok, ровно 80 % — soft, 99,9 % — soft, ровно 100 % — full', () => {
    const at = (used: number) => consultationState('free', used, NOW);
    expect(at(0)).toMatchObject({ usedPercent: 0, state: 'ok' });
    expect(at(35.9)).toMatchObject({ state: 'ok' });
    expect(at(36)).toMatchObject({ usedPercent: 80, state: 'soft' });
    expect(at(44.9)).toMatchObject({ state: 'soft' });
    expect(at(45)).toMatchObject({ usedPercent: 100, state: 'full' });
    expect(at(90)).toMatchObject({ usedPercent: 100, state: 'full' });
  });

  it('сброс на первое число следующего месяца; Max без счёта', () => {
    expect(consultationState('basic', 10, NOW)?.resetsAt).toBe('2027-01-01T00:00:00.000Z');
    expect(consultationState('basic', 10, '2026-12-31T23:59:59.999Z')?.resetsAt).toBe(
      '2027-01-01T00:00:00.000Z',
    );
    expect(consultationState('max', 99_999, NOW)).toBeNull();
  });

  it('поведение при полном объёме: warn по умолчанию, block по настройке', () => {
    expect(consultationOnFull({})).toBe('warn');
    expect(consultationOnFull({ OPENQAREER_CONSULTATION_ON_FULL: 'block' })).toBe('block');
    expect(consultationOnFull({ OPENQAREER_CONSULTATION_ON_FULL: 'что-то' })).toBe('warn');
  });
});

describe('использование из ходов за календарный месяц', () => {
  function database() {
    const db = new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE turns (candidate_id TEXT, idempotency_key TEXT, status TEXT,
      total_tokens INTEGER, created_at TEXT)`);
    return db;
  }
  const insert = (
    db: DatabaseSync,
    key: string,
    status: string,
    tokens: number | null,
    at: string,
  ) => db.prepare('INSERT INTO turns VALUES (?, ?, ?, ?, ?)').run('c1', key, status, tokens, at);

  it('считает завершённые ходы месяца; другой месяц и чужие ходы не входят', () => {
    const db = database();
    insert(db, 'a', 'completed', CONSULTATION.averageTurnTokens * 2, '2026-12-02T00:00:00.000Z');
    insert(db, 'b', 'completed', null, '2026-12-03T00:00:00.000Z');
    insert(db, 'c', 'failed', 9_999, '2026-12-03T00:00:00.000Z');
    insert(db, 'd', 'completed', 5_000, '2026-11-30T23:59:59.000Z');
    db.prepare(
      "INSERT INTO turns VALUES ('c2', 'e', 'completed', 100000, '2026-12-04T00:00:00.000Z')",
    ).run();
    expect(readConsultationUsed(db, 'c1', NOW)).toBe(3);
    expect(readConsultationUsed(db, 'c1', '2027-01-01T00:00:00.000Z')).toBe(0);
  });
});
