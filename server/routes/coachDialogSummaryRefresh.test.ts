import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { CoachTurnInput } from '../domain/coach';
import { CoachProviderError, type CoachProvider } from '../providers/coachProvider';
import { createCandidate, createStore, output, turnRequest } from '../data/sqliteTestHarness';
import { refreshDialogSummary } from './coachDialogSummaryRefresh';

const answer = (message: string) => ({
  ...output,
  result: { ...output.result, message, memoryCandidates: [], nextQuestion: null },
});

/** Беседа из `turns` ходов; возвращает вход последнего хода, как его собрал сервер. */
function conversation(turns: number, reply = 'Ответ консультанта') {
  const store = createStore();
  const candidate = createCandidate(store);
  let last: { key: string; input: CoachTurnInput } | undefined;
  for (let index = 0; index < turns; index += 1) {
    const key = randomUUID();
    const started = store.startTurn(candidate.id, key, {
      ...turnRequest,
      messageId: randomUUID(),
      content: index === 0 ? 'Мой минимум 450 000 рублей' : `Реплика ${index}`,
      stage: 'profile',
    });
    if (started.state !== 'ready') throw new Error('turn not ready');
    last = { key, input: started.input as CoachTurnInput };
    store.completeTurn(candidate.id, key, answer(`${reply} ${index}`));
  }
  return { store, candidate, last: last! };
}

const providerReturning = (text: string): CoachProvider & { calls: CoachTurnInput[] } => {
  const calls: CoachTurnInput[] = [];
  return {
    calls,
    createTurn: async (input) => {
      calls.push(input);
      return { ...output, result: { ...output.result, message: text } };
    },
  };
};

const log = { warn: vi.fn() };

describe('обновление скользящей сводки после хода', () => {
  it('ничего не зовёт, пока всё помещается в окно', async () => {
    const { store, candidate, last } = conversation(4);
    const provider = providerReturning('Сводка');
    await refreshDialogSummary({ store, provider, log }, candidate.id, last.key, last.input);
    expect(provider.calls).toHaveLength(0);
  });

  it('сворачивает вытесненное и сохраняет; следующий ход получает сводку', async () => {
    const { store, candidate, last } = conversation(8);
    const provider = providerReturning('Факты: минимум 450 000 рублей');
    // Окно хода сузили искусственно: потолок входа проверяется в тестах бюджета.
    await refreshDialogSummary(
      { store, provider, log, keepLast: 7 },
      candidate.id,
      last.key,
      last.input,
    );
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.internalPurpose).toBe('dialog-summary');
    expect(provider.calls[0]?.messages[0]?.content).toContain('450 000');
    const next = store.startTurn(candidate.id, randomUUID(), {
      ...turnRequest,
      messageId: randomUUID(),
      content: 'Дальше',
      stage: 'profile',
    });
    expect(next.state === 'ready' && next.input.dialogSummary?.text).toContain('450 000');
  });

  it('ошибка модели не роняет ход и оставляет прежнюю сводку', async () => {
    const { store, candidate, last } = conversation(8);
    const ok = providerReturning('Первая сводка');
    await refreshDialogSummary(
      { store, provider: ok, log, keepLast: 7 },
      candidate.id,
      last.key,
      last.input,
    );
    const failing: CoachProvider = {
      createTurn: async () => {
        throw new CoachProviderError('provider_timeout', 504, true);
      },
    };
    const next = conversation(8);
    await expect(
      refreshDialogSummary(
        { store: next.store, provider: failing, log, keepLast: 7 },
        next.candidate.id,
        next.last.key,
        next.last.input,
      ),
    ).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalled();
    const kept = store.startTurn(candidate.id, randomUUID(), {
      ...turnRequest,
      messageId: randomUUID(),
      content: 'Ещё',
      stage: 'profile',
    });
    expect(kept.state === 'ready' && kept.input.dialogSummary?.text).toBe('Первая сводка');
  });

  it('не запускает два обновления одной беседы одновременно', async () => {
    const { store, candidate, last } = conversation(8);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls: number[] = [];
    const slow: CoachProvider = {
      createTurn: async () => {
        calls.push(1);
        await gate;
        return { ...output, result: { ...output.result, message: 'Сводка' } };
      },
    };
    const first = refreshDialogSummary(
      { store, provider: slow, log, keepLast: 7 },
      candidate.id,
      last.key,
      last.input,
    );
    const second = refreshDialogSummary(
      { store, provider: slow, log, keepLast: 7 },
      candidate.id,
      last.key,
      last.input,
    );
    release();
    await Promise.all([first, second]);
    expect(calls).toHaveLength(1);
  });

  it('пропускает служебные шаги', async () => {
    const { store, candidate, last } = conversation(8);
    const provider = providerReturning('Сводка');
    await refreshDialogSummary({ store, provider, log, keepLast: 7 }, candidate.id, last.key, {
      ...last.input,
      internalPurpose: 'structured-stage',
    });
    expect(provider.calls).toHaveLength(0);
  });
});
