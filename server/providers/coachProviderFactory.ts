import type { CoachProvider } from './coachProvider';
import {
  allowedModels,
  modelRegistry,
  type ProviderId,
} from './modelRegistry';
import { coachSchemaOnceEnabled } from './coachSchemaOnce';
import { NativeCoachProvider } from './nativeCoachProvider';
import {
  OpenAICoachProvider,
  type OpenAICoachModel,
} from './openAICoachProvider';
import {
  isOpenAICompatibleProvider,
  OpenAICompatibleCoachProvider,
} from './openAICompatibleCoachProvider';
import { OpenRouterCoachProvider } from './openRouterCoachProvider';
import type { OpenRouterPoolSort } from './openRouterPools';
import {
  cloudflareGatewayHeaders,
  geminiGatewayBaseUrl,
  type CloudflareGatewayConfig,
} from './cloudflareAiGateway';

export interface CoachProviderFactoryOptions {
  provider: ProviderId;
  apiKey: string;
  model?: string;
  folderId?: string;
  /** Тоннель Cloudflare: без него Gemini не строится вовсе (B183). */
  cloudflareGateway?: CloudflareGatewayConfig;
  /** Потолок ступени очереди; без него — общий `PROVIDER_STAGE_TIMEOUT_MS`. */
  timeoutMs?: number;
  /** Пул fp8 OpenRouter вместо выбора по умолчанию (`openRouterPools.ts`). */
  pool?: OpenRouterPoolSort;
  /** Рассуждение вместо принятого в реестре для модели. */
  reasoningEffort?: 'low';
}

/**
 * Решение владельца 2026-09-02: Gemini ходит только через тоннель Cloudflare.
 * Прямой вызов с прод-хоста до 3.7-flash не доходит вовсе, поэтому «без
 * тоннеля пойдём напрямую» — это молчаливый отказ в проде.
 */
function buildGeminiProvider(
  options: CoachProviderFactoryOptions,
  model: string,
  thinkingLevel: 'low' | 'high' | undefined,
): CoachProvider {
  if (!options.cloudflareGateway) {
    throw new Error('gemini requires a configured Cloudflare AI Gateway');
  }
  return new NativeCoachProvider({
    provider: 'gemini',
    apiKey: options.apiKey,
    baseUrl: geminiGatewayBaseUrl(options.cloudflareGateway),
    model,
    extraHeaders: cloudflareGatewayHeaders(options.cloudflareGateway),
    ...(thinkingLevel ? { thinkingLevel } : {}),
    schemaOnce: coachSchemaOnceEnabled('gemini'),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
}

function buildOpenRouterProvider(
  options: CoachProviderFactoryOptions,
  model: string,
  modelDefinition: { structuredOutput: boolean; thinkingLevel?: 'low' | 'high' },
): CoachProvider {
  const reasoningEffort = options.reasoningEffort ?? modelDefinition.thinkingLevel;
  return new OpenRouterCoachProvider({
    apiKey: options.apiKey,
    model,
    structuredOutput: modelDefinition.structuredOutput,
    schemaOnce: coachSchemaOnceEnabled('openrouter'),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(options.pool ? { pool: options.pool } : {}),
    timeoutMs: options.timeoutMs,
  });
}

export function buildCoachProvider(
  options: CoachProviderFactoryOptions,
): CoachProvider {
  const definition = modelRegistry[options.provider];
  const model =
    options.model ?? allowedModels(options.provider)[0]?.id;
  const modelDefinition = definition.models.find((item) => item.id === model);
  if (!model || !modelDefinition || !allowedModels(options.provider).includes(modelDefinition)) {
    throw new Error(`model is not allowed for provider ${options.provider}`);
  }
  if (options.provider === 'openai') {
    // Реестр уже проверил модель; список из одной строки запрещал её сменить (B183).
    const schemaOnce = coachSchemaOnceEnabled('openai');
    const openAI = { apiKey: options.apiKey, timeoutMs: options.timeoutMs, schemaOnce };
    return new OpenAICoachProvider({ ...openAI, model: model as OpenAICoachModel });
  }
  if (options.provider === 'openrouter') return buildOpenRouterProvider(options, model, modelDefinition);
  if (isOpenAICompatibleProvider(options.provider)) {
    return new OpenAICompatibleCoachProvider({
      provider: options.provider,
      apiKey: options.apiKey,
      baseUrl: definition.baseUrl,
      model,
      structuredOutput: modelDefinition.structuredOutput,
      schemaOnce: coachSchemaOnceEnabled(options.provider),
      reasoningEffort:
        options.provider === 'groq' || options.provider === 'cerebras'
          ? 'high'
          : undefined,
      timeoutMs: options.timeoutMs,
    });
  }
  if (options.provider === 'gemini') {
    return buildGeminiProvider(options, model, modelDefinition.thinkingLevel);
  }
  return new NativeCoachProvider({
    provider: options.provider,
    apiKey: options.apiKey,
    baseUrl: definition.baseUrl,
    model,
    folderId: options.folderId,
    timeoutMs: options.timeoutMs,
  });
}
