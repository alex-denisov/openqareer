import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { CoachTurnInput } from '../domain/coach';
import { DIALOG_SUMMARY_MAX_CHARS } from '../domain/coachDialogSummary';
import { CoachProviderError, type CoachProvider } from '../providers/coachProvider';
import { createCandidate, createStore, output, turnRequest } from '../data/sqliteTestHarness';
import { refreshDialogSummary } from './coachDialogSummaryRefresh';

const answer = (message: string) => ({
  ...output,
  result: { ...output.result, message, memoryCandidates: [], nextQuestion: null },
});
const TURNS = 7;

/** Беседа из `turns` ходов; возвращает вход последнего хода, как его собрал сервер. */
function conversation(turns: number) {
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
    store.completeTurn(candidate.id, key, answer(`Ответ консультанта ${index}`));
  }
  return { store, candidate, last: last! };
}

const providerReturning = (...texts: string[]): CoachProvider & { calls: CoachTurnInput[] } => {
  const calls: CoachTurnInput[] = [];
  return {
    calls,
    createTurn: async (input) => {
      calls.push(input);
      const text = texts[Math.min(calls.length - 1, texts.length - 1)]!;
      return { ...output, result: { ...output.result, message: text } };
    },
  };
};

const log = { warn: vi.fn() };
const nextInput = (c: ReturnType<typeof conversation>) => {
  const next = c.store.startTurn(c.candidate.id, randomUUID(), {
    ...turnRequest,
    messageId: randomUUID(),
    content: 'Дальше',
    stage: 'profile',
  });
  return next.state === 'ready' ? next.input : undefined;
};

describe('обновление скользящей сводки после хода', () => {
  it('ничего не зовёт, пока окно не доросло', async () => {
    const c = conversation(TURNS - 1);
    const provider = providerReturning('Сводка');
    await refreshDialogSummary(
      { store: c.store, provider, log },
      c.candidate.id,
      c.last.key,
      c.last.input,
    );
    expect(provider.calls).toHaveLength(0);
  });

  it('сворачивает пачку, сохраняет; следующий ход получает сводку и короткое окно', async () => {
    const c = conversation(TURNS);
    const provider = providerReturning('Факты: минимум 450 000 рублей');
    await refreshDialogSummary(
      { store: c.store, provider, log },
      c.candidate.id,
      c.last.key,
      c.last.input,
    );
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.internalPurpose).toBe('dialog-summary');
    expect(provider.calls[0]?.messages[0]?.content).toContain('450 000');
    const next = nextInput(c);
    expect(next?.dialogSummary?.text).toContain('450 000');
    expect(next?.messages.length).toBeLessThan(14);
  });

  it('ошибка модели не роняет ход и оставляет прежние сводку и окно', async () => {
    const c = conversation(TURNS);
    const failing: CoachProvider = {
      createTurn: async () => {
        throw new CoachProviderError('provider_timeout', 504, true);
      },
    };
    await expect(
      refreshDialogSummary(
        { store: c.store, provider: failing, log },
        c.candidate.id,
        c.last.key,
        c.last.input,
      ),
    ).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalled();
    const next = nextInput(c);
    expect(next?.dialogSummary).toBeUndefined();
    expect(next?.messages).toHaveLength(15);
  });

  it('слишком длинную сводку просит сжать и сохраняет сжатую', async () => {
    const c = conversation(TURNS);
    const provider = providerReturning(
      'я'.repeat(DIALOG_SUMMARY_MAX_CHARS + 50),
      'Короткая сводка',
    );
    await refreshDialogSummary(
      { store: c.store, provider, log },
      c.candidate.id,
      c.last.key,
      c.last.input,
    );
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[1]?.stageContext).toContain('сожми');
    expect(nextInput(c)?.dialogSummary?.text).toBe('Короткая сводка');
  });

  it('если и сжатая длинна, не сохраняет: прежнее остаётся', async () => {
    const c = conversation(TURNS);
    const provider = providerReturning('я'.repeat(DIALOG_SUMMARY_MAX_CHARS + 50));
    await refreshDialogSummary(
      { store: c.store, provider, log },
      c.candidate.id,
      c.last.key,
      c.last.input,
    );
    expect(provider.calls).toHaveLength(2);
    expect(nextInput(c)?.dialogSummary).toBeUndefined();
  });

  it('сводка, потерявшая большую часть прежней, не сохраняется', async () => {
    const c = conversation(TURNS);
    const first = providerReturning('Ф'.repeat(600));
    await refreshDialogSummary(
      { store: c.store, provider: first, log },
      c.candidate.id,
      c.last.key,
      c.last.input,
    );
    // Ещё три хода: окно снова доросло.
    for (let index = 0; index < 3; index += 1) {
      const key = randomUUID();
      const started = c.store.startTurn(c.candidate.id, key, {
        ...turnRequest,
        messageId: randomUUID(),
        content: `Ещё ${index}`,
        stage: 'profile',
      });
      c.store.completeTurn(c.candidate.id, key, answer(`Ответ ${index}`));
      c.last = {
        key,
        input: started.state === 'ready' ? (started.input as CoachTurnInput) : c.last.input,
      };
    }
    const lossy = providerReturning('коротко');
    await refreshDialogSummary(
      { store: c.store, provider: lossy, log },
      c.candidate.id,
      c.last.key,
      c.last.input,
    );
    expect(lossy.calls).toHaveLength(1);
    expect(nextInput(c)?.dialogSummary?.text).toBe('Ф'.repeat(600));
  });

  it('после неудачи пауза 10 минут, три неудачи подряд — остановка до конца беседы, успех сбрасывает', async () => {
    const c = conversation(TURNS);
    let clock = 0;
    const failing = providerReturning('x'.repeat(DIALOG_SUMMARY_MAX_CHARS + 1));
    const run = (provider: CoachProvider) =>
      refreshDialogSummary(
        { store: c.store, provider, log, now: () => clock },
        c.candidate.id,
        c.last.key,
        c.last.input,
      );
    await run(failing);
    const afterFirst = failing.calls.length;
    expect(afterFirst).toBe(2);
    await run(failing);
    expect(failing.calls).toHaveLength(afterFirst);
    clock += 11 * 60_000;
    await run(failing);
    clock += 11 * 60_000;
    await run(failing);
    expect(failing.calls).toHaveLength(afterFirst * 3);
    clock += 60 * 60_000;
    await run(failing);
    expect(failing.calls).toHaveLength(afterFirst * 3);
  });

  it('успешная свёртка сбрасывает счётчик неудач', async () => {
    const c = conversation(TURNS);
    let clock = 0;
    const run = (provider: CoachProvider) =>
      refreshDialogSummary(
        { store: c.store, provider, log, now: () => clock },
        c.candidate.id,
        c.last.key,
        c.last.input,
      );
    const failing: CoachProvider = {
      createTurn: async () => {
        throw new CoachProviderError('provider_timeout', 504, true);
      },
    };
    await run(failing);
    clock += 11 * 60_000;
    const ok = providerReturning('Сводка');
    await run(ok);
    expect(ok.calls).toHaveLength(1);
    expect(nextInput(c)?.dialogSummary?.text).toBe('Сводка');
  });

  it('окно не зависит от рыночных наблюдений входа', async () => {
    const c = conversation(TURNS);
    const observations = Array.from({ length: 20 }, (_, index) => ({
      ref: `market:hh:v${index}`,
      source: 'hh' as const,
      title: 'Роль',
      company: 'Компания',
      location: 'Москва',
      sourceUrl: 'https://hh.ru/vacancy/1',
      observedAt: '2026-12-01T10:00:00.000Z',
    }));
    const provider = providerReturning('Сводка');
    await refreshDialogSummary({ store: c.store, provider, log }, c.candidate.id, c.last.key, {
      ...c.last.input,
      marketObservations: observations,
    } as CoachTurnInput);
    expect(provider.calls).toHaveLength(1);
  });

  it('не запускает два обновления одной беседы одновременно', async () => {
    const c = conversation(TURNS);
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
      { store: c.store, provider: slow, log },
      c.candidate.id,
      c.last.key,
      c.last.input,
    );
    const second = refreshDialogSummary(
      { store: c.store, provider: slow, log },
      c.candidate.id,
      c.last.key,
      c.last.input,
    );
    release();
    await Promise.all([first, second]);
    expect(calls).toHaveLength(1);
  });

  it('пропускает служебные шаги', async () => {
    const c = conversation(TURNS);
    const provider = providerReturning('Сводка');
    await refreshDialogSummary({ store: c.store, provider, log }, c.candidate.id, c.last.key, {
      ...c.last.input,
      internalPurpose: 'structured-stage',
    });
    expect(provider.calls).toHaveLength(0);
  });
});
