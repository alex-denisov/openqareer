import type { CoachTurnInput, CoachTurnResult } from '../domain/coach';
import type { CoachTurnSplit } from '../domain/coachReplySchema';
import type { ProviderId } from './modelRegistry';

export interface ProviderUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Сколько входа модель прочла из кэша; есть только у провайдеров, которые это сообщают (B580). */
  cachedInputTokens?: number;
  /** Сколько выхода ушло на рассуждение модели, а не на ответ (H0); часть `outputTokens`. */
  reasoningTokens?: number;
  /** Цена хода по счёту провайдера, USD; OpenRouter присылает её в `usage.cost`. */
  costUsd?: number;
}

export interface CoachProviderResult {
  result: CoachTurnResult;
  provider: ProviderId;
  model: string;
  responseId: string;
  usage: ProviderUsage;
  /**
   * Что ответившая ступень реально отправила модели: схема ответа во входе или только как
   * структурный вывод, и какая именно (B-H1/H2). Без поля — схема была во входе, полная.
   */
  requestShape?: { contractInInput: boolean; schemaName: string };
  routing?: {
    fallbackUsed: boolean;
    attempts: Array<{
      provider: ProviderId;
      /**
       * Очередь состоит из моделей: две ступени могут жить за одним
       * провайдером, и без имени модели их не различить (B183).
       */
      model?: string;
      status: 'succeeded' | 'failed' | 'skipped';
      code?: ProviderErrorCode | 'provider_cooldown';
    }>;
  };
}

export interface CoachTurnOptions {
  /**
   * A server step that reads structured output rejects an answer it cannot use; the provider
   * queue then asks the next route instead of returning it (B564).
   */
  readonly accept?: (result: CoachProviderResult['result']) => boolean;
  /**
   * Softer than `accept`: an answer it dislikes sends the turn to the next route, but stays the
   * answer when no route does better. A candidate's turn must not fail over a weak reply.
   */
  readonly prefer?: (result: CoachProviderResult['result']) => boolean;
  /**
   * 28.10 (владелец): ход в диалоге делится на ответ консультанта (`reply`) и
   * фоновый разбор эксперта и стратега (`analysis`) с предложениями и треком.
   */
  readonly split?: CoachTurnSplit;
  /** Момент (мс эпохи), к которому весь ход должен быть готов: клиент ждёт 240 с (28.10). */
  readonly deadlineAt?: number;
  /**
   * 29.10 (владелец): кандидат читает ответ консультанта по мере генерации.
   * Ступень зовёт с текстом `message`, накопленным к этому моменту; пустая
   * строка — сброс: ступень упала посреди потока, следующая начнёт заново.
   */
  readonly onMessageText?: (text: string) => void;
  /**
   * Общий ключ хода для всех вызовов ролей одного хода: по нему журнал состава входа (H0)
   * считает вызовов на ход. В журнал уходит только его хэш.
   */
  readonly turnKey?: string;
}

export interface CoachProvider {
  createTurn(
    input: CoachTurnInput,
    idempotencyKey: string,
    options?: CoachTurnOptions,
  ): Promise<CoachProviderResult>;
}

export type ProviderErrorCode =
  | 'provider_rate_limited'
  | 'provider_budget_exhausted'
  | 'provider_timeout'
  | 'provider_unavailable'
  | 'provider_output_invalid';

export type ProviderOutputDiagnostic =
  | 'response_incomplete_max_output_tokens'
  | 'response_incomplete_other'
  | 'response_refusal'
  | 'response_text_missing'
  | 'response_json_invalid'
  | 'response_schema_invalid'
  /** Ход исчерпал своё время до ответа ступени (28.10). */
  | 'turn_deadline';

export class CoachProviderError extends Error {
  constructor(
    readonly code: ProviderErrorCode,
    readonly statusCode: 429 | 502 | 503 | 504,
    readonly retryable: boolean,
    readonly diagnostic?: ProviderOutputDiagnostic,
    readonly role?: CoachTurnInput['activeRole'],
    /** Every route tried before giving up: the journal names who failed and how. */
    readonly attempts?: NonNullable<CoachProviderResult['routing']>['attempts'],
  ) {
    super(code);
    this.name = 'CoachProviderError';
  }
}
