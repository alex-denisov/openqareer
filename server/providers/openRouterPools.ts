/**
 * Круг 5 (решение владельца 01.12): вместо закреплённых 2–3 хостов — пул хостов модели с fp8 под
 * потолком цены. OpenRouter выбирает самый дешёвый хост и уводит в конец тех, чья задержка первого
 * токена p90 выше порога; отказ хоста ведёт к следующему. 01.12 закреплённые GLM-хосты отвечали 429
 * в 5 из 6 вызовов, а один исчез из каталога, при 40 хостах у модели.
 *
 * Потолок — $ за 1 млн токенов, вход/выход; хост дороже не выбирается никогда.
 */
export interface OpenRouterPool {
  readonly quantization: 'fp8';
  readonly inputPerMillionUsd: number;
  readonly outputPerMillionUsd: number;
  readonly maxLatencyP90Seconds: number;
}

export const OPENROUTER_POOLS: Readonly<Record<string, OpenRouterPool>> = {
  'deepseek/deepseek-v4.1-flash-1017': { quantization: 'fp8', inputPerMillionUsd: 0.12, outputPerMillionUsd: 0.5, maxLatencyP90Seconds: 3 },
  'deepseek/deepseek-v4.1-flash': { quantization: 'fp8', inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6, maxLatencyP90Seconds: 3 },
  'deepseek/deepseek-v4-flash': { quantization: 'fp8', inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.3, maxLatencyP90Seconds: 3 },
  'z-ai/glm-5.3-flash': { quantization: 'fp8', inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.5, maxLatencyP90Seconds: 3 },
};

/** `latency` — самый быстрый хост; `price` — самый дешёвый, а медленнее порога p90 уходят в конец. */
export type OpenRouterPoolSort = 'latency' | 'price';

/** Поля пула для интерактивного запроса; `undefined` — у модели пула нет. Фон собирает свой блок. */
export function openRouterPoolRouting(model: string | undefined, sort: OpenRouterPoolSort = 'latency') {
  const pool = model ? OPENROUTER_POOLS[model] : undefined;
  if (!pool) return undefined;
  return {
    quantizations: [pool.quantization],
    max_price: { prompt: pool.inputPerMillionUsd, completion: pool.outputPerMillionUsd },
    sort,
    ...(sort === 'price' ? { preferred_max_latency: { p90: pool.maxLatencyP90Seconds } } : {}),
    allow_fallbacks: true as const,
  };
}
