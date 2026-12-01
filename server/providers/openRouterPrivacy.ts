/**
 * Owner 28.10 lifted B082; CPO 28.10: candidate data only with data_collection
 * deny, never to free models. Every request with such data asks providers to
 * deny data collection; free models and pools, whose endpoints may train on
 * prompts, never receive it. A live check from prod (28.10): the paid chain
 * models answer 200 with `data_collection: 'deny'`, a `:free` model gets 404
 * «No endpoints found matching your data policy».
 */
import { openRouterPoolRouting } from './openRouterPools';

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
  /** Модель запроса: у модели из пулов (`openRouterPools.ts`) — пул fp8 по цене с порогом задержки (01.12). */
  readonly model?: string;
}): { provider?: Record<string, unknown> } {
  // Письмо и сообщения (`fastest`) — без пула: 01.12 на пуле fp8 письмо вышло 3–4 из 6 против 6 из 6.
  const pool = input.fastest ? undefined : openRouterPoolRouting(input.model);
  const provider = {
    ...(input.personal ? { data_collection: 'deny' as const } : {}),
    ...(input.requireParameters ? { require_parameters: true as const } : {}),
    ...(input.fastest ? { sort: 'latency' as const } : {}),
    ...(pool ?? {}),
  };
  return Object.keys(provider).length ? { provider } : {};
}

export function isOpenRouterBaseUrl(baseUrl: string | undefined): boolean {
  return Boolean(baseUrl?.includes('openrouter.ai'));
}
