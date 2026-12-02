import { createHash } from 'node:crypto';
import type { CoachTurnInput } from '../domain/coach';
import { coachInputComposition } from '../domain/coachInputComposition';
import {
  CoachProviderError,
  type CoachProvider,
  type CoachProviderResult,
  type CoachTurnOptions,
} from './coachProvider';

/** Одна строка журнала: размеры и счётчики вызова роли, без содержания хода (H0). */
export interface CoachCallRecord {
  readonly turnKey: string | null;
  readonly role: string;
  readonly split: 'reply' | 'analysis' | null;
  readonly purpose: string | null;
  readonly phase: string;
  readonly outcome: 'ok' | string;
  readonly provider: string | null;
  readonly model: string | null;
  readonly blocks: Readonly<Record<string, number>>;
  readonly estimatedTokens: number;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cachedInputTokens: number | null;
  readonly reasoningTokens: number | null;
  readonly costUsd: number | null;
  readonly durationMs: number;
}

export interface MeteredCoachProviderOptions {
  inner: CoachProvider;
  sink: (record: CoachCallRecord) => void;
  now?: () => number;
}

/**
 * Журнал состава входа консультанта (H0, B-H0): на каждый вызов роли — токены каждого блока
 * входа и счётчики `usage` ответившей ступени. Стоит под бюджетом входа: видит то, что
 * реально уходит в очередь моделей. Сбой журнала ход не ломает.
 */
export class MeteredCoachProvider implements CoachProvider {
  private readonly inner: CoachProvider;
  private readonly sink: (record: CoachCallRecord) => void;
  private readonly now: () => number;

  constructor(options: MeteredCoachProviderOptions) {
    this.inner = options.inner;
    this.sink = options.sink;
    this.now = options.now ?? Date.now;
  }

  async createTurn(
    input: CoachTurnInput,
    idempotencyKey: string,
    options?: CoachTurnOptions,
  ): Promise<CoachProviderResult> {
    const startedAt = this.now();
    try {
      const output = await this.inner.createTurn(input, idempotencyKey, options);
      this.record(input, options, startedAt, 'ok', output);
      return output;
    } catch (error) {
      this.record(
        input,
        options,
        startedAt,
        error instanceof CoachProviderError ? error.code : 'unexpected_error',
      );
      throw error;
    }
  }

  private record(
    input: CoachTurnInput,
    options: CoachTurnOptions | undefined,
    startedAt: number,
    outcome: string,
    output?: CoachProviderResult,
  ): void {
    try {
      const composition = coachInputComposition(input);
      const usage = output?.usage;
      this.sink({
        turnKey: options?.turnKey
          ? createHash('sha256').update(options.turnKey).digest('hex').slice(0, 16)
          : null,
        role: input.activeRole ?? 'career_consultant',
        split: options?.split ?? null,
        purpose: input.internalPurpose ?? null,
        phase: input.phase,
        outcome,
        provider: output?.provider ?? null,
        model: output?.model ?? null,
        blocks: composition.blocks,
        estimatedTokens: composition.estimatedTokens,
        inputTokens: usage?.inputTokens ?? null,
        outputTokens: usage?.outputTokens ?? null,
        cachedInputTokens: usage?.cachedInputTokens ?? null,
        reasoningTokens: usage?.reasoningTokens ?? null,
        costUsd: usage?.costUsd ?? null,
        durationMs: Math.max(0, this.now() - startedAt),
      });
    } catch (error) {
      process.stderr.write(
        `${JSON.stringify({ level: 40, time: Date.now(), msg: 'coach-call-journal-failed', error: error instanceof Error ? error.message : 'unknown' })}\n`,
      );
    }
  }
}
