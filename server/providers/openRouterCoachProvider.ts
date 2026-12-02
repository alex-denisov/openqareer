import OpenAI from 'openai';
import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  RateLimitError,
} from 'openai/error';
import {
  COACH_TURN_JSON_SCHEMA,
  coachProviderTurnResultSchema as coachTurnResultSchema,
  type CoachTurnInput,
} from '../domain/coach';
import { serializeCoachInput } from '../domain/coachInputSerialization';
import { careerInstructionsForRole } from '../prompts/careerRolePrompts';
import { outputBudgetForRole } from './openAICoachProvider';
import {
  CoachProviderError,
  type CoachProvider,
  type CoachProviderResult,
  type CoachTurnOptions,
} from './coachProvider';
import { collectedCompletion, streamChatCompletion } from './chatCompletionStream';
import {
  PROVIDER_STAGE_MAX_RETRIES,
  PROVIDER_STAGE_TIMEOUT_MS,
} from './stageTimeout';
import { isMutableModelAlias } from './modelRegistry';
import { isFreeOpenRouterModel, openRouterRouting } from './openRouterPrivacy';
import type { OpenRouterPoolSort } from './openRouterPools';
import { sharedOpenRouterHostPins, type OpenRouterHostPins } from './openRouterHostPins';

const OPENROUTER_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b:free';
/**
 * Имя приложения в заголовке `X-Title`. Раньше здесь стояло «synthetic
 * evaluation»: до решения владельца 28.10 в OpenRouter уходили только
 * синтетические ходы (B082), теперь туда идут и персональные данные кандидатов.
 */
export const OPENROUTER_APP_TITLE = 'OpenQareer';

export interface OpenRouterCoachProviderOptions {
  apiKey: string;
  model?: string;
  /**
   * Схему вывода OpenRouter держит, и просить её честнее, чем вырезать JSON из
   * прозы: разбор `extractJsonPayload` оставался лишь на случай отказа модели.
   */
  structuredOutput?: boolean;
  /** `reasoning_effort` запроса; `high`, пока модель в реестре не названа иначе (B580). */
  reasoningEffort?: 'low' | 'high';
  /** B-H1: схема идёт только как `response_format`, во входе её нет; нужен `structuredOutput`. */
  schemaOnce?: boolean;
  timeoutMs?: number;
  /** Пул fp8 под потолком цены вместо выбора OpenRouter по умолчанию. */
  pool?: OpenRouterPoolSort;
  client?: OpenAI;
  /** Закрепления хостов за беседами; по умолчанию общее хранилище процесса. */
  hostPins?: OpenRouterHostPins;
  /** Строка журнала хода (JSON без содержимого); по умолчанию stdout, как у `coach-route-attempts`. */
  log?: (line: string) => void;
}
export class OpenRouterCoachProvider implements CoachProvider {
  private readonly client: OpenAI;
  private readonly model: string;
  private readonly structuredOutput: boolean;
  private readonly reasoningEffort: 'low' | 'high';
  private readonly schemaOnce: boolean;
  private readonly timeoutMs: number;
  private readonly pool: OpenRouterPoolSort | undefined;
  private readonly hostPins: OpenRouterHostPins;
  private readonly log: (line: string) => void;

  constructor(options: OpenRouterCoachProviderOptions) {
    this.timeoutMs = options.timeoutMs ?? PROVIDER_STAGE_TIMEOUT_MS;
    this.pool = options.pool;
    this.hostPins = options.hostPins ?? sharedOpenRouterHostPins;
    this.log = options.log ?? ((line) => void process.stdout.write(`${line}\n`));
    this.model = options.model ?? OPENROUTER_MODEL;
    this.structuredOutput = options.structuredOutput ?? false;
    this.reasoningEffort = options.reasoningEffort ?? 'high';
    this.schemaOnce = (options.schemaOnce ?? false) && this.structuredOutput;
    this.client =
      options.client ??
      new OpenAI({
        apiKey: options.apiKey,
        baseURL: 'https://openrouter.ai/api/v1',
        timeout: this.timeoutMs,
        maxRetries: PROVIDER_STAGE_MAX_RETRIES,
        defaultHeaders: {
          'HTTP-Referer': 'https://openqareer.com',
          'X-Title': OPENROUTER_APP_TITLE,
        },
      });
  }

  async createTurn(
    input: CoachTurnInput,
    idempotencyKey: string,
    options?: CoachTurnOptions,
  ): Promise<CoachProviderResult> {
    const personal = input.dataClass !== 'synthetic';
    // Candidate data never reaches a free model or pool: their endpoints may train on it (28.10).
    if (personal && isFreeOpenRouterModel(this.model)) {
      throw new CoachProviderError('provider_unavailable', 503, false);
    }
    // Закрепление живёт на беседу и модель: у разных моделей разные хосты.
    const pinKey = `${input.conversationId ?? input.candidateReference}|${this.model}`;
    const preferredHost = this.hostPins.get(pinKey);
    try {
      const request: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
        model: this.model,
        messages: [
          {
            role: 'system',
            content: careerInstructionsForRole(input.activeRole, input.internalPurpose),
          },
          {
            role: 'user',
            content: serializeCoachInput(input, { outputContract: !this.schemaOnce }),
          },
        ],
        reasoning_effort: this.reasoningEffort,
        // Рассуждение тратит тот же бюджет, что и ответ: потолок в 2 400
        // обрезал ход на середине JSON, и наружу это выглядело как
        // `provider_output_invalid` (замер B185). Место под ответ считается той
        // же функцией, что и у OpenAI, — расходиться им незачем.
        max_completion_tokens: outputBudgetForRole(input.activeRole, 'high'),
        ...(this.structuredOutput
          ? {
              response_format: {
                type: 'json_schema' as const,
                json_schema: {
                  name: 'career_coach_turn',
                  strict: true,
                  schema: COACH_TURN_JSON_SCHEMA,
                },
              },
            }
          : {}),
        // `openrouter/free` — пул: без `require_parameters` он вправе увести вызов
        // к модели без схемы. Названной модели это условие ставить нельзя:
        // OpenRouter отвечает `404 No endpoints found` (живая проверка 2026-09-03).
        ...openRouterRouting({
          model: this.model,
          personal,
          ...(this.pool ? { pool: this.pool } : {}),
          requireParameters: this.structuredOutput && isMutableModelAlias(this.model),
          ...(preferredHost ? { preferredHost } : {}),
        }),
      };
      // 29.10: a listener reads the reply as it is written; the result is the same either way.
      const onMessageText = options?.onMessageText;
      const response = onMessageText
        ? await streamChatCompletion(this.client, request, {
            idempotencyKey,
            timeoutMs: this.timeoutMs,
            onMessageText,
          })
        : collectedCompletion(await this.client.chat.completions.create(request, { idempotencyKey }));
      const content = response.content;
      if (!content) {
        throw new CoachProviderError(
          'provider_output_invalid',
          502,
          true,
        );
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(extractJsonPayload(content));
      } catch {
        throw new CoachProviderError(
          'provider_output_invalid',
          502,
          true,
        );
      }
      const result = coachTurnResultSchema.safeParse(parsed);
      if (!result.success) {
        throw new CoachProviderError(
          'provider_output_invalid',
          502,
          true,
        );
      }

      this.recordHost(pinKey, response, preferredHost);
      return {
        result: result.data,
        provider: 'openrouter',
        model: response.model,
        responseId: response.id,
        usage: usageOf(response.usage),
        requestShape: { contractInInput: !this.schemaOnce, schemaName: 'career_coach_turn' },
      };
    } catch (error) {
      if (error instanceof CoachProviderError) {
        throw error;
      }
      if (error instanceof RateLimitError) {
        this.hostPins.clear(pinKey);
        throw new CoachProviderError(
          'provider_rate_limited',
          429,
          true,
        );
      }
      if (error instanceof APIConnectionTimeoutError) {
        throw new CoachProviderError('provider_timeout', 504, true);
      }
      if (error instanceof APIConnectionError) {
        this.hostPins.clear(pinKey);
        throw new CoachProviderError(
          'provider_unavailable',
          503,
          true,
        );
      }
      if (error instanceof APIError) {
        if (error.status === 429 || (error.status && error.status >= 500)) {
          this.hostPins.clear(pinKey);
        }
        if (error.status === 429) {
          throw new CoachProviderError(
            'provider_rate_limited',
            429,
            true,
          );
        }
        if (error.status === 402) {
          throw new CoachProviderError(
            'provider_budget_exhausted',
            502,
            false,
          );
        }
        if (error.status && error.status >= 500) {
          throw new CoachProviderError(
            'provider_unavailable',
            503,
            true,
          );
        }
      }
      throw new CoachProviderError('provider_unavailable', 503, true);
    }
  }
  /** Закрепляет ответивший хост и пишет в журнал долю кэша входа; сбой записи ход не роняет. */
  private recordHost(
    pinKey: string,
    response: { provider?: string; usage?: OpenRouterUsage },
    preferredHost: string | undefined,
  ): void {
    try {
      if (response.provider) this.hostPins.set(pinKey, response.provider);
      const usage = usageOf(response.usage);
      if (!response.provider && usage.cachedInputTokens === undefined) return;
      this.log(
        JSON.stringify({
          level: 30,
          time: Date.now(),
          msg: 'coach-host-pin',
          model: this.model,
          host: response.provider ?? null,
          pinned: preferredHost !== undefined && preferredHost === response.provider,
          inputTokens: usage.inputTokens,
          ...(usage.cachedInputTokens !== undefined
            ? {
                cachedTokens: usage.cachedInputTokens,
                cachedShare: usage.inputTokens ? Number((usage.cachedInputTokens / usage.inputTokens).toFixed(3)) : 0,
              }
            : {}),
        }),
      );
    } catch {
      // Журнал и закрепление — наблюдаемость и кэш: их сбой не должен стоить кандидату ответа.
    }
  }
}

/** OpenRouter кладёт в `usage` ещё кэш и цену — поля вне типов OpenAI SDK. */
type OpenRouterUsage = OpenAI.Completions.CompletionUsage & { cost?: number };

function usageOf(usage: OpenRouterUsage | undefined) {
  const cached = usage?.prompt_tokens_details?.cached_tokens;
  const reasoning = usage?.completion_tokens_details?.reasoning_tokens;
  return {
    inputTokens: usage?.prompt_tokens ?? 0,
    outputTokens: usage?.completion_tokens ?? 0,
    totalTokens: usage?.total_tokens ?? 0,
    ...(typeof cached === 'number' ? { cachedInputTokens: cached } : {}),
    ...(typeof reasoning === 'number' ? { reasoningTokens: reasoning } : {}),
    ...(typeof usage?.cost === 'number' ? { costUsd: usage.cost } : {}),
  };
}

function extractJsonPayload(text: string): string {
  const trimmed = text.trim();
  const match = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(trimmed);
  if (match && match[1]) {
    return match[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}
