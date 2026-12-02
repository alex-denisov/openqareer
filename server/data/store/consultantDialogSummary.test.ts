import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { DIALOG_SUMMARY_REFRESH_AFTER } from '../../domain/coachDialogSummary';
import { createCandidate, createStore, output, turnRequest } from '../sqliteTestHarness';

type Store = ReturnType<typeof createStore>;
const answer = (message: string) => ({ ...output, result: { ...output.result, message, memoryCandidates: [], nextQuestion: null } });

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

describe('скользящая сводка диалога в хранилище', () => {
  it('не просит обновления, пока вытеснено меньше порога', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, 3);
    // 5 реплик до хода, окно держит все пять: вытеснять нечего.
    expect(store.planConsultantDialogSummary(candidate.id, keys[2]!, 5)).toBeNull();
  });

  it('просит обновление с вытесненными репликами и прежним текстом, сохраняет и подставляет в ход', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, 6, 'Мой минимум 450 000 рублей');
    const task = store.planConsultantDialogSummary(candidate.id, keys[5]!, 11 - DIALOG_SUMMARY_REFRESH_AFTER);
    expect(task).not.toBeNull();
    expect(task!.input.internalPurpose).toBe('dialog-summary');
    expect(task!.input.messages[0]?.content).toContain('450 000');
    expect(task!.input.messages).toHaveLength(DIALOG_SUMMARY_REFRESH_AFTER);

    expect(store.saveConsultantDialogSummary(candidate.id, task!, 'Факты: минимум 450 000 рублей')).toBe(true);

    const next = store.startTurn(candidate.id, randomUUID(), { ...turnRequest, messageId: randomUUID(), content: 'Дальше', stage: 'profile' });
    expect(next.state === 'ready' && next.input.dialogSummary?.text).toContain('450 000');
    expect(next.state === 'ready' && next.input.dialogSummary?.throughMessageId).toBe(task!.throughMessageId);
  });

  it('после сохранения покрытие сдвинулось: сразу повторно не просит', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, 6);
    const task = store.planConsultantDialogSummary(candidate.id, keys[5]!, 7)!;
    store.saveConsultantDialogSummary(candidate.id, task, 'Сводка');
    expect(store.planConsultantDialogSummary(candidate.id, keys[5]!, 7)).toBeNull();
  });

  it('хранит сводку запечатанной, текст не лежит в базе открытым', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, 6);
    const task = store.planConsultantDialogSummary(candidate.id, keys[5]!, 7)!;
    store.saveConsultantDialogSummary(candidate.id, task, 'СЕКРЕТНАЯ СВОДКА 450 000');
    const rows = db(store).prepare('SELECT * FROM consultant_dialog_summaries').all();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('СЕКРЕТНАЯ');
  });

  it('удаление беседы удаляет её сводку', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, 6);
    const task = store.planConsultantDialogSummary(candidate.id, keys[5]!, 7)!;
    store.saveConsultantDialogSummary(candidate.id, task, 'Сводка');
    store.closeConsultantConversation(candidate.id);
    expect(store.deleteConsultantConversation(candidate.id, task.conversationId)).toBe(true);
    expect(db(store).prepare('SELECT COUNT(*) AS n FROM consultant_dialog_summaries').get()).toEqual({ n: 0 });
  });

  it('разговор о вакансии сводку не получает', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const keys = runTurns(store, candidate.id, 6);
    db(store).prepare('DELETE FROM consultant_conversation_turns WHERE idempotency_key = ?').run(keys[5]!);
    expect(store.planConsultantDialogSummary(candidate.id, keys[5]!, 7)).toBeNull();
  });
});
