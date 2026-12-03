import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  CONSULTATION,
  consultationState,
  consultationWeight,
  countConsultationToday,
  readConsultationUsed,
  recordConsultationUsage,
} from './consultationVolume';
import { MIGRATION_CONSULTATION_USAGE } from './consultationUsageSchema';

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

  it('предохранитель вдвое выше прежних месячных квот, суточный потолок 100 для всех тарифов', () => {
    expect(CONSULTATION.fuse).toEqual({ free: 60, basic: 600, pro: 2_000, max: null });
    expect(CONSULTATION.dailyTurnCeiling).toBe(100);
  });

  it('процент — целая часть (used*100)/budget без накопления погрешности', () => {
    expect(consultationState('basic', 44.9, NOW)?.usedPercent).toBe(29);
    expect(consultationState('pro', 599.99, NOW)?.usedPercent).toBe(99);
  });
});

describe('журнал использования консультации', () => {
  function database() {
    const db = new DatabaseSync(':memory:');
    db.exec(MIGRATION_CONSULTATION_USAGE);
    db.exec(
      'CREATE TABLE turns (candidate_id TEXT, idempotency_key TEXT, status TEXT, created_at TEXT)',
    );
    return db;
  }

  it('ход под новым ключом — одна строка; тот же ключ после повторного завершения прибавляет вес и счётчик', () => {
    const db = database();
    recordConsultationUsage(db, 'c1', 'k1', CONSULTATION.averageTurnTokens * 2, NOW);
    expect(readConsultationUsed(db, 'c1', NOW)).toBe(2);
    recordConsultationUsage(db, 'c1', 'k1', CONSULTATION.averageTurnTokens * 2, NOW);
    expect(readConsultationUsed(db, 'c1', NOW)).toBe(4);
    expect(countConsultationToday(db, 'c1', NOW)).toBe(2);
  });

  it('ход без данных об usage — один средний ход; чужие кандидаты и другой месяц не входят', () => {
    const db = database();
    recordConsultationUsage(db, 'c1', 'a', null, NOW);
    recordConsultationUsage(db, 'c2', 'b', 99_999, NOW);
    recordConsultationUsage(db, 'c1', 'old', 6_000, '2026-11-30T23:59:59.000Z');
    expect(readConsultationUsed(db, 'c1', NOW)).toBe(1);
    expect(readConsultationUsed(db, 'c1', '2027-01-01T00:00:00.000Z')).toBe(0);
  });

  it('удаление ходов вместе с беседой журнал не трогает', () => {
    const db = database();
    db.prepare("INSERT INTO turns VALUES ('c1', 'k1', 'completed', ?)").run(NOW);
    recordConsultationUsage(db, 'c1', 'k1', 6_000, NOW);
    db.exec('DELETE FROM turns');
    expect(readConsultationUsed(db, 'c1', NOW)).toBe(1);
    expect(countConsultationToday(db, 'c1', NOW)).toBe(1);
  });

  it('за сутки считает только события текущих суток', () => {
    const db = database();
    recordConsultationUsage(db, 'c1', 'today', 6_000, NOW);
    recordConsultationUsage(db, 'c1', 'yesterday', 6_000, '2026-12-09T23:59:00.000Z');
    expect(countConsultationToday(db, 'c1', NOW)).toBe(1);
  });
});
