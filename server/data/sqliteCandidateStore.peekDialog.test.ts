import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createCandidate, createStore, output, turnRequest } from './sqliteTestHarness';

const MSG = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;
const KEY = (n: number) => `bbbbbbbb-bbbb-4bbb-8bbb-${String(n).padStart(12, '0')}`;

type Store = ReturnType<typeof createStore>;

function ask(store: Store, candidateId: string, n: number, extra: Record<string, unknown> = {}) {
  const request = { ...turnRequest, messageId: MSG(n), content: `Вопрос ${n}`, stage: 'today', ...extra } as never;
  const started = store.startTurn(candidateId, KEY(n), request);
  if (started.state !== 'ready') throw new Error('expected a ready turn');
  store.completeTurn(candidateId, KEY(n), output);
}

/** Квота диалогов: прогноз «откроет ли ход новый диалог» совпадает с решением истории консультанта. */
describe('peekConsultantDialog: прогноз совпадает с записью хода', () => {
  it('нет диалога — новый; продолжение раздела — тот же диалог; другой раздел и простой — новый', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const request = (stage: string, n: number) => ({ ...turnRequest, messageId: MSG(n), content: 'x', stage }) as never;
    expect(store.peekConsultantDialog(candidate.id, KEY(1), request('today', 1))).toEqual({
      conversationId: null,
      opensNew: true,
    });
    ask(store, candidate.id, 1);
    const open = store.currentConsultantConversation(candidate.id, 'today')!;
    expect(store.peekConsultantDialog(candidate.id, KEY(2), request('today', 2))).toEqual({
      conversationId: open.id,
      opensNew: false,
    });
    expect(store.peekConsultantDialog(candidate.id, KEY(2), request('profile', 2))).toEqual({
      conversationId: null,
      opensNew: true,
    });
    // Уже записанный ключ — тот же диалог.
    expect(store.peekConsultantDialog(candidate.id, KEY(1), request('profile', 1))).toEqual({
      conversationId: open.id,
      opensNew: false,
    });
    const database = (store as unknown as { database: DatabaseSync }).database;
    database
      .prepare('UPDATE consultant_conversations SET last_message_at = ? WHERE id = ?')
      .run('2026-10-02T10:00:00.000Z', open.id);
    expect(store.peekConsultantDialog(candidate.id, KEY(3), request('today', 3)).opensNew).toBe(true);
  });

  it('смена темы компании внутри раздела открывает новый диалог — и прогноз, и запись хода', () => {
    const store = createStore();
    const candidate = createCandidate(store);
    const company = (id: string) => ({ subject: { kind: 'company', id, title: id } });
    ask(store, candidate.id, 1, company('company-a'));
    const first = store.currentConsultantConversation(candidate.id, 'today')!;
    const same = { ...turnRequest, messageId: MSG(2), content: 'x', stage: 'today', ...company('company-a') } as never;
    const other = { ...turnRequest, messageId: MSG(2), content: 'x', stage: 'today', ...company('company-b') } as never;
    expect(store.peekConsultantDialog(candidate.id, KEY(2), same)).toEqual({ conversationId: first.id, opensNew: false });
    expect(store.peekConsultantDialog(candidate.id, KEY(2), other).opensNew).toBe(true);
    ask(store, candidate.id, 2, company('company-b'));
    expect(store.currentConsultantConversation(candidate.id, 'today')?.id).not.toBe(first.id);
  });
});
