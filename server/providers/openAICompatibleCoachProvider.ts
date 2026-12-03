import OpenAI from 'openai';
import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  RateLimitError,
} from 'openai/error';
import {
  coachProviderTurnResultSchema as coachTurnResultSchema,
  type CoachTurnInput,
} from '../domain/coach';
import { serializeCoachInput } from '../domain/coachInputSerialization';
import { coachOutputSchemaFor } from '../domain/coachReplySchema';
import { careerInstructionsForRole } from '../prompts/careerRolePrompts';
import {
  CoachProviderError,
  type CoachProvider,
  type CoachProviderResult,
  type CoachTurnOptions,
} from './coachProvider';
import type { ProviderId } from './modelRegistry';
import { outputBudgetForRole } from './openAICoachProvider';
import { PROVIDER_STAGE_MAX_RETRIES, PROVIDER_STAGE_TIMEOUT_MS } from './stageTimeout';

export type OpenAICompatibleProviderId =
  | 'fireworks'
  | 'groq'
  | 'mistral'
  | 'cerebras'
  | 'kilocode'
  | 'nvidia'
  | 'opencode_zen'
  | 'tokenrouter'
  | 'sambanova'
  | 'pollinations'
  | 'huggingface';

export interface OpenAICompatibleCoachProviderOptions {
  provider: OpenAICompatibleProviderId;
  apiKey: string;
  baseUrl: string;
  model: string;
  structuredOutput: boolean;
  reasoningEffort?: 'low' | 'medium' | 'high';
  /** B-H1: схема только как `response_format`; нужен `structuredOutput`. */
  schemaOnce?: boolean;
  timeoutMs?: number;
  client?: OpenAI;
}

export class OpenAICompatibleCoachProvider implements CoachProvider {
  private readonly client: OpenAI;
  private readonly provider: OpenAICompatibleProviderId;
  private readonly model: string;
  private readonly structuredOutput: boolean;
  private readonly schemaOnce: boolean;
  private readonly reasoningEffort?: 'low' | 'medium' | 'high';

  constructor(options: OpenAICompatibleCoachProviderOptions) {
    this.provider = options.provider;
    this.model = options.model;
    this.structuredOutput = options.structuredOutput;
    this.schemaOnce = (options.schemaOnce ?? false) && options.structuredOutput;
    this.reasoningEffort = options.reasoningEffort;
    this.client =
      options.client ??
      new OpenAI({
        apiKey: options.apiKey,
        baseURL: options.baseUrl,
        timeout: options.timeoutMs ?? PROVIDER_STAGE_TIMEOUT_MS,
        maxRetries: PROVIDER_STAGE_MAX_RETRIES,
      });
  }

  async createTurn(
    input: CoachTurnInput,
    idempotencyKey: string,
    options?: CoachTurnOptions,
  ): Promise<CoachProviderResult> {
    try {
      const outputSchema = coachOutputSchemaFor(input, options);
      const request: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
        model: this.model,
        messages: [
          {
            role: 'system',
            content: careerInstructionsForRole(input.activeRole, input.internalPurpose),
          },
          {
            role: 'user',
            content: serializeCoachInput(input, {
              outputContract: this.schemaOnce ? false : outputSchema.schema,
            }),
          },
        ],
        // Место под ответ по роли и под рассуждение — как у OpenAI: 2 400 резали стратега (28.10).
        max_completion_tokens: outputBudgetForRole(
          input.activeRole,
          this.reasoningEffort ?? 'medium',
        ),
        ...(this.reasoningEffort ? { reasoning_effort: this.reasoningEffort } : {}),
        ...(this.structuredOutput
          ? {
              response_format: {
                type: 'json_schema' as const,
                json_schema: {
                  name: outputSchema.name,
                  strict: true,
                  schema: outputSchema.schema,
                },
              },
            }
          : {}),
      };
      const response = await this.client.chat.completions.create(request, {
        idempotencyKey,
      });
      const content = response.choices[0]?.message.content;
      if (!content) {
        throw invalidOutput();
      }
      const result = parseCoachResult(content);
      return {
        result,
        provider: this.provider,
        model: response.model,
        responseId: response.id,
        requestShape: { contractInInput: !this.schemaOnce, schemaName: outputSchema.name },
        usage: {
          inputTokens: response.usage?.prompt_tokens ?? 0,
          outputTokens: response.usage?.completion_tokens ?? 0,
          totalTokens: response.usage?.total_tokens ?? 0,
        },
      };
    } catch (error) {
      throw mapProviderError(error);
    }
  }
}

function parseCoachResult(content: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw invalidOutput();
  }
  const result = coachTurnResultSchema.safeParse(parsed);
  if (!result.success) {
    throw invalidOutput();
  }
  return result.data;
}

function invalidOutput(): CoachProviderError {
  return new CoachProviderError('provider_output_invalid', 502, true);
}

function mapProviderError(error: unknown): CoachProviderError {
  if (error instanceof CoachProviderError) return error;
  if (error instanceof RateLimitError) {
    return new CoachProviderError('provider_rate_limited', 429, true);
  }
  if (error instanceof APIConnectionTimeoutError) {
    return new CoachProviderError('provider_timeout', 504, true);
  }
  if (error instanceof APIConnectionError) {
    return new CoachProviderError('provider_unavailable', 503, true);
  }
  if (error instanceof APIError) {
    return new CoachProviderError(
      'provider_unavailable',
      error.status && error.status >= 500 ? 503 : 502,
      error.status === 408 || error.status === 409 || error.status === 429,
    );
  }
  return new CoachProviderError('provider_unavailable', 503, true);
}

export function isOpenAICompatibleProvider(
  provider: ProviderId,
): provider is OpenAICompatibleProviderId {
  return [
    'fireworks',
    'groq',
    'mistral',
    'cerebras',
    'kilocode',
    'nvidia',
    'opencode_zen',
    'tokenrouter',
    'sambanova',
    'pollinations',
    'huggingface',
  ].includes(provider);
}
