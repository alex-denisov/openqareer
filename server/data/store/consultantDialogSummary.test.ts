import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { DIALOG_FOLD_BATCH, DIALOG_SUMMARY_MAX_CHARS } from '../../domain/coachDialogSummary';
import { createCandidate, createStore, output, turnRequest } from '../sqliteTestHarness';

type Store = ReturnType<typeof createStore>;
const answer = (message: string) => ({ ...output, result: { ...output.result, message, memoryCandidates: [], nextQuestion: null } });
const summaryResult = (text: string) => ({
  ...output,
  provider: 'openrouter' as const,
  model: 'deepseek/deepseek-v4-flash',
  usage: { inputTokens: 900, outputTokens: 300, totalTokens: 1200, costUsd: 0.0004 },
  result: { ...output.result, message: text },
});

function runTurns(store: Store, candidateId: string, count: number, firstText = 'Начало беседы') {
  const keys: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const key = randomUUID();
    keys.push(key);
    store.startTurn(candidateId, key, {
      ...turnRequest,
      messageId: randomUUID(),
      content: index === 0 ? firstText : `Реплика кандидата ${index}`,
      stage: 'profile',
    });
    store.completeTurn(candidateId, key, answer(`Ответ консультанта ${index}`));
  }
  return keys;
}

const db = (store: Store) => (store as unknown as { database: DatabaseSync }).database;
const nextTurn = (store: Store, candidateId: string) =>
  store.startTurn(candidateId, randomUUID(), { ...turnRequest, messageId: randomUUID(), content: 'Дальше', stage: 'profile' });

/** 7 ходов = 14 реплик: окно дорастает до верхней границы. */
const FOLD_TURNS = 7;

describe('скользящая сводка диалога в хранилище', () => {
  it('не просит обновления, пока окно не доросло, и не расшифровывает реплики', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, FOLD_TURNS - 1);
    db(store).prepare("UPDATE messages SET body_cipher = 'v1.битый' WHERE candidate_id = ?").run(candidate.id);
    expect(store.planConsultantDialogSummary(candidate.id, keys[keys.length - 1]!)).toBeNull();
  });

  it('просит обновление с самыми старыми репликами, покрытие кончается на последней поданной', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, FOLD_TURNS, 'Мой минимум 450 000 рублей');
    const task = store.planConsultantDialogSummary(candidate.id, keys[FOLD_TURNS - 1]!);
    expect(task?.input.internalPurpose).toBe('dialog-summary');
    expect(task?.input.messages).toHaveLength(DIALOG_FOLD_BATCH);
    expect(task?.input.messages[0]?.content).toContain('450 000');
    expect(task?.throughMessageId).toBe(task?.input.messages[DIALOG_FOLD_BATCH - 1]?.id);
  });

  it('после сохранения окно и сводка меняются вместе; сразу повторно не просит', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, FOLD_TURNS);
    const task = store.planConsultantDialogSummary(candidate.id, keys[FOLD_TURNS - 1]!)!;
    expect(store.saveConsultantDialogSummary(candidate.id, task, summaryResult('Факты: минимум 450 000 рублей'))).toBe(true);
    expect(store.planConsultantDialogSummary(candidate.id, keys[FOLD_TURNS - 1]!)).toBeNull();

    const next = nextTurn(store, candidate.id);
    if (next.state !== 'ready') throw new Error('turn not ready');
    expect(next.input.dialogSummary).toEqual({ text: 'Факты: минимум 450 000 рублей', throughMessageId: task.throughMessageId });
    expect(next.input.messages.map((m) => m.id)).not.toContain(task.throughMessageId);
    expect(next.input.messages).toHaveLength(14 - DIALOG_FOLD_BATCH + 1);
  });

  it('хранит сводку запечатанной вместе с расходом на неё', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, FOLD_TURNS);
    const task = store.planConsultantDialogSummary(candidate.id, keys[FOLD_TURNS - 1]!)!;
    store.saveConsultantDialogSummary(candidate.id, task, summaryResult('СЕКРЕТНАЯ СВОДКА 450 000'));
    const rows = db(store).prepare('SELECT * FROM consultant_dialog_summaries').all() as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('СЕКРЕТНАЯ');
    expect(rows[0]).toMatchObject({ provider: 'openrouter', model: 'deepseek/deepseek-v4-flash', input_tokens: 900, output_tokens: 300, cost_usd: 0.0004 });
  });

  it('слишком длинную сводку не сохраняет и оставляет прежнюю', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, FOLD_TURNS);
    const task = store.planConsultantDialogSummary(candidate.id, keys[FOLD_TURNS - 1]!)!;
    store.saveConsultantDialogSummary(candidate.id, task, summaryResult('Прежняя'));
    const longer = { ...task, throughMessageId: 'другая' };
    expect(store.saveConsultantDialogSummary(candidate.id, longer, summaryResult('я'.repeat(DIALOG_SUMMARY_MAX_CHARS + 1)))).toBe(false);
    const next = nextTurn(store, candidate.id);
    expect(next.state === 'ready' && next.input.dialogSummary?.text).toBe('Прежняя');
  });

  it('копит расход по беседе и не даёт старой свёртке затереть новую', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, FOLD_TURNS);
    const first = store.planConsultantDialogSummary(candidate.id, keys[FOLD_TURNS - 1]!)!;
    store.saveConsultantDialogSummary(candidate.id, first, summaryResult('Первая'));
    const later = runTurns(store, candidate.id, 3);
    const second = store.planConsultantDialogSummary(candidate.id, later[2]!)!;
    store.saveConsultantDialogSummary(candidate.id, second, summaryResult('Вторая'));
    expect(db(store).prepare('SELECT fold_count, total_input_tokens, total_output_tokens, total_cost_usd, cost_usd FROM consultant_dialog_summaries').get())
      .toEqual({ fold_count: 2, total_input_tokens: 1800, total_output_tokens: 600, total_cost_usd: 0.0008, cost_usd: 0.0004 });
    expect(store.saveConsultantDialogSummary(candidate.id, first, summaryResult('Устаревшая'))).toBe(false);
    const next = nextTurn(store, candidate.id);
    expect(next.state === 'ready' && next.input.dialogSummary?.text).toBe('Вторая');
  });

  it('нечитаемая сводка не ломает ход: он идёт без неё', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, FOLD_TURNS);
    const task = store.planConsultantDialogSummary(candidate.id, keys[FOLD_TURNS - 1]!)!;
    store.saveConsultantDialogSummary(candidate.id, task, summaryResult('Сводка'));
    db(store).prepare("UPDATE consultant_dialog_summaries SET summary_cipher = 'v1.битый'").run();
    const next = nextTurn(store, candidate.id);
    expect(next.state).toBe('ready');
    expect(next.state === 'ready' && next.input.dialogSummary).toBeUndefined();
  });

  it('удаление беседы удаляет её сводку; открытая беседа и сводка попадают в экспорт', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, FOLD_TURNS);
    const task = store.planConsultantDialogSummary(candidate.id, keys[FOLD_TURNS - 1]!)!;
    store.saveConsultantDialogSummary(candidate.id, task, summaryResult('Сводка для экспорта'));
    expect(store.exportConsultantConversations(candidate.id).map((c) => c.dialogSummary)).toContain('Сводка для экспорта');
    store.closeConsultantConversation(candidate.id);
    expect(store.deleteConsultantConversation(candidate.id, task.conversationId)).toBe(true);
    expect(db(store).prepare('SELECT COUNT(*) AS n FROM consultant_dialog_summaries').get()).toEqual({ n: 0 });
  });

  it('удаление кандидата каскадом удаляет сводку', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, FOLD_TURNS);
    const task = store.planConsultantDialogSummary(candidate.id, keys[FOLD_TURNS - 1]!)!;
    store.saveConsultantDialogSummary(candidate.id, task, summaryResult('Сводка'));
    db(store).prepare('DELETE FROM consultant_conversations WHERE candidate_id = ?').run(candidate.id);
    expect(db(store).prepare('SELECT COUNT(*) AS n FROM consultant_dialog_summaries').get()).toEqual({ n: 0 });
  });

  it('разговор о вакансии сводку не получает', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, FOLD_TURNS);
    db(store).prepare('DELETE FROM consultant_conversation_turns WHERE idempotency_key = ?').run(keys[FOLD_TURNS - 1]!);
    expect(store.planConsultantDialogSummary(candidate.id, keys[FOLD_TURNS - 1]!)).toBeNull();
  });
});
