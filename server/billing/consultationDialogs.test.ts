import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { MIGRATION_CONSULTATION_USAGE } from './consultationUsageSchema';
import {
  CONSULTATION_DIALOGS,
  consultationState,
  countDialogTurns,
  countDialogsInMonth,
  countTurnsToday,
  dialogCountedThisMonth,
  monthlyTurnFuse,
  recordConsultationUsage,
} from './consultationDialogs';

const NOW = '2026-12-10T10:00:00.000Z';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION_CONSULTATION_USAGE);
  return db;
}

describe('диалоги консультанта: конфигурация и состояния', () => {
  it('лимиты 3 / 10 / 40 / без счёта; суточный потолок 100; предохранитель 2 × лимит × потолок диалога', () => {
    expect(CONSULTATION_DIALOGS.limits).toEqual({ free: 3, basic: 10, pro: 40, max: null });
    expect(CONSULTATION_DIALOGS.dailyTurnCeiling).toBe(100);
    expect(monthlyTurnFuse('free', 60)).toBe(360);
    expect(monthlyTurnFuse('basic', 60)).toBe(1_200);
    expect(monthlyTurnFuse('pro', 60)).toBe(4_800);
    expect(monthlyTurnFuse('max', 60)).toBeNull();
  });

  it('состояния: ok, full при исчерпанных диалогах (приоритетнее), dialog_full на потолке длины', () => {
    expect(consultationState('free', 2, 10, 60, NOW)).toMatchObject({
      dialogsUsed: 2,
      dialogsLimit: 3,
      state: 'ok',
      upgradePlan: null,
    });
    expect(consultationState('free', 3, 10, 60, NOW)).toMatchObject({
      state: 'full',
      upgradePlan: 'basic',
    });
    expect(consultationState('free', 1, 60, 60, NOW)).toMatchObject({
      state: 'dialog_full',
      upgradePlan: null,
    });
    expect(consultationState('free', 3, 60, 60, NOW).state).toBe('full');
    expect(consultationState('pro', 40, 0, 60, NOW)).toMatchObject({
      state: 'full',
      upgradePlan: 'max',
    });
    expect(consultationState('max', 500, 0, 60, NOW)).toMatchObject({
      dialogsLimit: null,
      state: 'ok',
      upgradePlan: null,
    });
  });

  it('сброс первого числа следующего месяца', () => {
    expect(consultationState('basic', 0, 0, 60, NOW).resetsAt).toBe('2027-01-01T00:00:00.000Z');
    expect(consultationState('basic', 0, 0, 60, '2026-12-31T23:59:59.999Z').resetsAt).toBe(
      '2027-01-01T00:00:00.000Z',
    );
  });
});

describe('журнал диалогов', () => {
  it('диалог считается с первой реплики; продолжение его не умножает; длина диалога — сумма ходов', () => {
    const db = database();
    recordConsultationUsage(db, 'c1', 'k1', 'd1', NOW);
    recordConsultationUsage(db, 'c1', 'k2', 'd1', NOW);
    recordConsultationUsage(db, 'c1', 'k3', 'd2', NOW);
    expect(countDialogsInMonth(db, 'c1', NOW)).toBe(2);
    expect(countDialogTurns(db, 'c1', 'd1')).toBe(2);
    expect(dialogCountedThisMonth(db, 'c1', 'd1', NOW)).toBe(true);
    expect(dialogCountedThisMonth(db, 'c1', 'd3', NOW)).toBe(false);
  });

  it('повтор ключа после удаления хода прибавляет счётчик, а не теряется', () => {
    const db = database();
    recordConsultationUsage(db, 'c1', 'k1', 'd1', NOW);
    recordConsultationUsage(db, 'c1', 'k1', 'd1', NOW);
    expect(countDialogTurns(db, 'c1', 'd1')).toBe(2);
    expect(countDialogsInMonth(db, 'c1', NOW)).toBe(1);
  });

  it('служебные ходы без диалога не считаются диалогом, но входят в суточный счёт; другой месяц и чужой кандидат не входят', () => {
    const db = database();
    recordConsultationUsage(db, 'c1', 'service', null, NOW);
    recordConsultationUsage(db, 'c2', 'other', 'dx', NOW);
    recordConsultationUsage(db, 'c1', 'old', 'd0', '2026-11-30T23:59:00.000Z');
    expect(countDialogsInMonth(db, 'c1', NOW)).toBe(0);
    expect(countTurnsToday(db, 'c1', NOW)).toBe(1);
    expect(countDialogsInMonth(db, 'c1', '2026-11-30T23:59:00.000Z')).toBe(1);
  });

  it('удаление таблицы ходов журнал не трогает (нет внешних ключей)', () => {
    const db = database();
    db.exec('CREATE TABLE turns (candidate_id TEXT, idempotency_key TEXT)');
    recordConsultationUsage(db, 'c1', 'k1', 'd1', NOW);
    db.exec('DROP TABLE turns');
    expect(countDialogsInMonth(db, 'c1', NOW)).toBe(1);
  });
});
