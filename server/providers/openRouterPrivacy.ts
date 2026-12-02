/**
 * Owner 28.10 lifted B082; CPO 28.10: candidate data only with data_collection
 * deny, never to free models. Every request with such data asks providers to
 * deny data collection; free models and pools, whose endpoints may train on
 * prompts, never receive it. A live check from prod (28.10): the paid chain
 * models answer 200 with `data_collection: 'deny'`, a `:free` model gets 404
 * «No endpoints found matching your data policy».
 */
import { openRouterPoolRouting, type OpenRouterPoolSort } from './openRouterPools';

const FREE_POOLS = new Set(['openrouter/free', 'openrouter/auto']);

export function isFreeOpenRouterModel(model: string): boolean {
  return model.endsWith(':free') || FREE_POOLS.has(model);
}

export class PersonalDataOnFreeModelError extends Error {
  constructor(model: string) {
    super(`candidate data is never sent to the free OpenRouter model ${model}`);
    this.name = 'PersonalDataOnFreeModelError';
  }
}

export function assertOpenRouterModelForPersonalData(model: string): void {
  if (isFreeOpenRouterModel(model)) throw new PersonalDataOnFreeModelError(model);
}

/** The `provider` block of an OpenRouter request; empty when nothing needs saying. */
export function openRouterRouting(input: {
  readonly personal: boolean;
  readonly requireParameters?: boolean;
  /**
   * Кандидат ждёт: провайдер с самым коротким ответом, а не самый дешёвый. 10.11 (B601) на 20 письмах
   * DeepSeek с выбором по задержке ответил за p50 9,4 с и max 15,6 с, с выбором по скорости вывода —
   * за 10,8 с и 47,4 с плюс один обрыв на 60 с: быстрый вывод не спасает от долгого старта у провайдера.
   */
  readonly fastest?: boolean;
  /** Модель запроса: потолок цены пула берётся по ней. */
  readonly model?: string;
  /** Пул fp8 под потолком цены (02.12: только где выиграл замер). */
  readonly pool?: OpenRouterPoolSort;
  /** Хост, ответивший на прошлый ход беседы: идёт первым, остальные ограничения остаются. */
  readonly preferredHost?: string;
}): { provider?: Record<string, unknown> } {
  const pool = input.pool ? openRouterPoolRouting(input.model, input.pool) : undefined;
  const provider = {
    ...(input.personal ? { data_collection: 'deny' as const } : {}),
    ...(input.requireParameters ? { require_parameters: true as const } : {}),
    ...(input.fastest ? { sort: 'latency' as const } : {}),
    ...(pool ?? {}),
    ...(input.preferredHost
      ? { order: [input.preferredHost], allow_fallbacks: true as const }
      : {}),
  };
  return Object.keys(provider).length ? { provider } : {};
}

export function isOpenRouterBaseUrl(baseUrl: string | undefined): boolean {
  return Boolean(baseUrl?.includes('openrouter.ai'));
}
