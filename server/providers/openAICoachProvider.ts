import { createHash } from 'node:crypto';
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
import {
  CoachProviderError,
  type CoachProvider,
  type CoachProviderResult,
  type CoachTurnOptions,
  type ProviderOutputDiagnostic,
} from './coachProvider';
import { streamResponse } from './responseStream';
import {
  PROVIDER_STAGE_MAX_RETRIES,
  PROVIDER_STAGE_TIMEOUT_MS,
} from './stageTimeout';

/** Модели OpenAI, которые реестр разрешает персональному маршруту (B183). */
export type OpenAICoachModel = 'gpt-5.6' | 'gpt-5.6-sol' | 'gpt-5.6-luna';

export interface OpenAICoachProviderOptions {
  apiKey: string;
  model: OpenAICoachModel;
  /** B-H1: схема только как `text.format`, во входе её нет. */
  schemaOnce?: boolean;
  timeoutMs?: number;
  client?: OpenAI;
}

/**
 * Выбор владельца: 2026-09-02 — `xhigh`, 2026-09-03 уточнено до `high`
 * (B183). Усилие едет вместе с местом под него — см. `outputBudgetForRole`.
 */
const COACH_REASONING_EFFORT = 'high' as const;

/**
 * 28.10 (владелец): стратег — самая долгая роль хода (25–48 с), он рассуждает на
 * `medium`. Потолок вывода остаётся от `high`: это предел, а не расход.
 */
function reasoningEffortForRole(role: CoachTurnInput['activeRole']): 'medium' | 'high' {
  return role === 'career_strategist' ? 'medium' : COACH_REASONING_EFFORT;
}

export class OpenAICoachProvider implements CoachProvider {
  private readonly client: OpenAI;
  private readonly model: OpenAICoachProviderOptions['model'];
  private readonly timeoutMs: number;
  private readonly schemaOnce: boolean;

  constructor(options: OpenAICoachProviderOptions) {
    this.schemaOnce = options.schemaOnce ?? false;
    this.timeoutMs = options.timeoutMs ?? PROVIDER_STAGE_TIMEOUT_MS;
    this.client =
      options.client ??
      new OpenAI({
        apiKey: options.apiKey,
        timeout: this.timeoutMs,
        maxRetries: PROVIDER_STAGE_MAX_RETRIES,
      });
    this.model = options.model;
  }

  async createTurn(
    input: CoachTurnInput,
    idempotencyKey: string,
    options?: CoachTurnOptions,
  ): Promise<CoachProviderResult> {
    try {
      const request: OpenAI.Responses.ResponseCreateParamsNonStreaming = {
        model: this.model,
        store: false,
        instructions: careerInstructionsForRole(input.activeRole, input.internalPurpose),
        input: serializeCoachInput(input, { outputContract: !this.schemaOnce }),
        reasoning: {
          effort: reasoningEffortForRole(input.activeRole),
          context: 'all_turns',
        },
        max_output_tokens: outputBudgetForRole(
          input.activeRole,
          COACH_REASONING_EFFORT,
        ),
        safety_identifier: hashCandidateReference(input.candidateReference),
        text: {
          format: {
            type: 'json_schema',
            name: 'career_coach_turn',
            strict: true,
            schema: COACH_TURN_JSON_SCHEMA,
          },
        },
      };
      // 29.10: a listener reads the reply as it is written; the checks below are the same.
      const onMessageText = options?.onMessageText;
      const response = onMessageText
        ? await streamResponse(this.client, request, {
            idempotencyKey,
            timeoutMs: this.timeoutMs,
            onMessageText,
          })
        : await this.client.responses.create(request, { idempotencyKey });

      if (response.status === 'incomplete') {
        throw invalidOutput(
          response.incomplete_details?.reason === 'max_output_tokens'
            ? 'response_incomplete_max_output_tokens'
            : 'response_incomplete_other',
          input.activeRole,
        );
      }
      if (hasRefusal(response.output)) {
        throw invalidOutput('response_refusal', input.activeRole);
      }
      if (!response.output_text) {
        throw invalidOutput('response_text_missing', input.activeRole);
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(response.output_text);
      } catch {
        throw invalidOutput('response_json_invalid', input.activeRole);
      }

      const result = coachTurnResultSchema.safeParse(parsed);
      if (!result.success) {
        throw invalidOutput('response_schema_invalid', input.activeRole);
      }

      return {
        result: result.data,
        provider: 'openai',
        model: response.model,
        responseId: response.id,
        requestShape: { contractInInput: !this.schemaOnce, schemaName: 'career_coach_turn' },
        usage: {
          inputTokens: response.usage?.input_tokens ?? 0,
          outputTokens: response.usage?.output_tokens ?? 0,
          totalTokens: response.usage?.total_tokens ?? 0,
        },
      };
    } catch (error) {
      if (error instanceof CoachProviderError) {
        throw error;
      }
      if (error instanceof RateLimitError) {
        if (error.code === 'credit_balance_exhausted') {
          throw new CoachProviderError(
            'provider_budget_exhausted',
            503,
            false,
          );
        }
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
        throw new CoachProviderError(
          'provider_unavailable',
          503,
          true,
        );
      }
      if (error instanceof APIError) {
        throw new CoachProviderError(
          'provider_unavailable',
          error.status && error.status >= 500 ? 503 : 502,
          error.status === 408 || error.status === 409 || error.status === 429,
        );
      }
      throw new CoachProviderError('provider_unavailable', 503, true);
    }
  }
}

/**
 * Рассуждение тратит **тот же** бюджет вывода, что и ответ.
 *
 * На проде ход коуча падал `response_incomplete_max_output_tokens`: усилие
 * подняли до `xhigh`, а потолок оставили прежним, и модель израсходовала его на
 * размышление, не дойдя до ответа (B183). Тот же дефект вскрылся у Gemini —
 * см. `geminiOutputBudget`. Усилие рассуждения обязано ехать вместе с местом
 * под него.
 */
export function outputBudgetForRole(
  role: CoachTurnInput['activeRole'],
  effort: OpenAI.Reasoning['effort'] = 'medium',
): number {
  const answer = role === 'career_strategist' ? 6_000 : 3_200;
  const reasoningHeadroom =
    effort === 'xhigh' || effort === 'max'
      ? 12_000
      : effort === 'high'
        ? 6_000
        : 0;
  return answer + reasoningHeadroom;
}

function hasRefusal(
  output: OpenAI.Responses.ResponseOutputItem[] | undefined,
): boolean {
  return (output ?? []).some(
    (item) =>
      item.type === 'message' &&
      item.content.some((content) => content.type === 'refusal'),
  );
}

function invalidOutput(
  diagnostic: ProviderOutputDiagnostic,
  role: CoachTurnInput['activeRole'],
): CoachProviderError {
  return new CoachProviderError(
    'provider_output_invalid',
    502,
    true,
    diagnostic,
    role,
  );
}

function hashCandidateReference(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
