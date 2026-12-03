import { createHash } from 'node:crypto';
import type { CoachTurnInput } from '../domain/coach';
import { coachInputComposition } from '../domain/coachInputComposition';
import { COACH_OUTPUT_SCHEMAS } from '../domain/coachOutputSchemas';
import type { CoachTurnSplit } from '../domain/coachReplySchema';
import {
  CoachProviderError,
  type CoachProvider,
  type CoachProviderResult,
  type CoachTurnOptions,
} from './coachProvider';

/** Итог одной ступени очереди: кто ответил или отказал и чем. Без текста ответа. */
export interface CoachCallAttempt {
  readonly provider: string;
  readonly model: string | null;
  readonly status: string;
  readonly code: string | null;
}

/** Одна строка журнала: размеры и счётчики вызова роли, без содержания хода (H0). */
export interface CoachCallRecord {
  readonly turnKey: string | null;
  readonly role: string;
  readonly split: CoachTurnSplit | null;
  readonly purpose: string | null;
  readonly phase: string;
  readonly outcome: 'ok' | string;
  readonly provider: string | null;
  readonly model: string | null;
  /** Схема, которую ответившая ступень просила у модели; `null` — ответа не было. */
  readonly schemaName: string | null;
  /** Лежала ли схема ещё и во входе; `null` — ответа не было. */
  readonly schemaInInput: boolean | null;
  readonly blocks: Readonly<Record<string, number>>;
  readonly unknownKeys: readonly string[];
  readonly estimatedTokens: number;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cachedInputTokens: number | null;
  readonly reasoningTokens: number | null;
  readonly costUsd: number | null;
  /** Каждая ступень очереди: паритет «до/после» меряется по ним, а не по итогу хода. */
  readonly attempts: readonly CoachCallAttempt[];
  readonly durationMs: number;
}

export interface MeteredCoachProviderOptions {
  inner: CoachProvider;
  sink: (record: CoachCallRecord) => void;
  now?: () => number;
}

const attemptsOf = (
  list: NonNullable<CoachProviderResult['routing']>['attempts'] | undefined,
): CoachCallAttempt[] =>
  (list ?? []).map((attempt) => ({
    provider: attempt.provider,
    model: attempt.model ?? null,
    status: attempt.status,
    code: attempt.code ?? null,
  }));

/**
 * Журнал состава входа консультанта (H0, B-H0): на каждый вызов роли — токены каждого блока
 * входа и счётчики `usage` ответившей ступени. Стоит под бюджетом входа: видит то, что
 * реально уходит в очередь моделей. Подсчёт и запись — после ответа, вне горячего пути хода;
 * сбой журнала ход не ломает.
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
      this.defer(input, options, startedAt, 'ok', output);
      return output;
    } catch (error) {
      const failure = error instanceof CoachProviderError ? error : undefined;
      this.defer(
        input,
        options,
        startedAt,
        failure?.code ?? 'unexpected_error',
        undefined,
        failure,
      );
      throw error;
    }
  }

  private defer(
    input: CoachTurnInput,
    options: CoachTurnOptions | undefined,
    startedAt: number,
    outcome: string,
    output?: CoachProviderResult,
    failure?: CoachProviderError,
  ): void {
    const durationMs = Math.max(0, this.now() - startedAt);
    setImmediate(() => {
      try {
        this.sink(this.build(input, options, durationMs, outcome, output, failure));
      } catch (error) {
        process.stderr.write(
          `${JSON.stringify({ level: 40, time: Date.now(), msg: 'coach-call-journal-failed', error: error instanceof Error ? error.message : 'unknown' })}\n`,
        );
      }
    });
  }

  private build(
    input: CoachTurnInput,
    options: CoachTurnOptions | undefined,
    durationMs: number,
    outcome: string,
    output: CoachProviderResult | undefined,
    failure: CoachProviderError | undefined,
  ): CoachCallRecord {
    const shape = output?.requestShape;
    const schemaName = shape?.schemaName ?? (output ? 'career_coach_turn' : null);
    const schemaInInput = output ? (shape?.contractInInput ?? true) : null;
    const composition = coachInputComposition(input, {
      outputContract:
        schemaInInput === false ? false : (COACH_OUTPUT_SCHEMAS[schemaName ?? ''] ?? true),
    });
    const usage = output?.usage;
    return {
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
      schemaName,
      schemaInInput,
      blocks: composition.blocks,
      unknownKeys: composition.unknownKeys,
      estimatedTokens: composition.estimatedTokens,
      inputTokens: usage?.inputTokens ?? null,
      outputTokens: usage?.outputTokens ?? null,
      cachedInputTokens: usage?.cachedInputTokens ?? null,
      reasoningTokens: usage?.reasoningTokens ?? null,
      costUsd: usage?.costUsd ?? null,
      attempts: attemptsOf(output?.routing?.attempts ?? failure?.attempts),
      durationMs,
    };
  }
}
