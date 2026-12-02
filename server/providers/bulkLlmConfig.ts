import { MODEL_CHAINS } from './modelChains';
import { OPENROUTER_POOLS } from './openRouterPools';

/** OpenRouter lane of the bulk chain: a pinned model, its pinned hosts and a price cap. */
export interface BulkOpenRouterLane {
  model: string;
  /** Pinned hosts in order: a price change or a rate limit of one does not stop the work. */
  provider: string;
  quantization: string;
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
  /**
   * 01.12: no pinned list — OpenRouter picks the cheapest host of the quantization under the price
   * cap and moves hosts slower than this p90 first-token latency to the end. Live run on the fit
   * task (12 vacancies, prod-size input): 1017 pool p50 4.7 s / p95 7.2 s at $0.00041 a call,
   * against the pinned v4.1 DeepInfra p50 10.0 s / p95 14.7 s at $0.00094. `provider` is then only
   * the ledger label.
   */
  pool?: { readonly maxLatencyP90Seconds: number };
}

/**
 * The fallback models of the bulk chain run on their fp8 pool under the price cap (`openRouterPools.ts`,
 * owner 01.12): the pinned lists of 19.10 had lost a host from the catalogue and answered 429 on two
 * more. `provider` is only the ledger label. Every host keeps `require_parameters`, so `reasoning`
 * and `max_tokens` still hold (`openRouterReasoning`).
 */
export const BULK_LANE_PINS: Readonly<Record<string, Omit<BulkOpenRouterLane, 'model'>>> = {
  ...Object.fromEntries(
    Object.entries(OPENROUTER_POOLS).map(([model, pool]) => [
      model,
      {
        provider: `pool/${pool.quantization}`,
        quantization: pool.quantization,
        inputPerMillionUsd: pool.inputPerMillionUsd,
        outputPerMillionUsd: pool.outputPerMillionUsd,
        pool: { maxLatencyP90Seconds: pool.maxLatencyP90Seconds },
      },
    ]),
  ),
  // Голова фона — хосты и потолок, с которыми фон работал на проде с 19.10 (B580); её скорость и цена не меняются.
  'deepseek/deepseek-v4-flash': {
    provider: 'streamlake/fp8,deepinfra/fp8,gmicloud/fp8',
    quantization: 'fp8',
    inputPerMillionUsd: 0.15,
    outputPerMillionUsd: 0.3,
  },
};

/** Фоновая линия подбора: единственная, где пул берёт хосты любого квантования (fp4 и ниже), решение владельца 02.12. */
export const ANY_QUANTIZATION_TASKS: ReadonlySet<string> = new Set(['vacancy-fit']);

/**
 * `quantizations` запроса: `undefined` — без ограничения. Только пулы и только линия подбора:
 * на 200 эталонных парах fp4 даёт 79 % против 80 % и около −30 % цены, у интерактива и прочих
 * фоновых задач качество на fp4 ниже, у них остаётся fp8. Закреплённые хосты не меняются.
 */
export function bulkQuantizations(lane: BulkOpenRouterLane, task: string): string[] | undefined {
  return lane.pool && ANY_QUANTIZATION_TASKS.has(task) ? undefined : [lane.quantization];
}

/**
 * 02.12 measure: a normal host gives its first token in 0.3-2.5 s, a bad one in 12-20 s. A call with
 * no token by then is cut and goes to the next host. `OPENQAREER_BULK_LLM_FIRST_TOKEN_MS` overrides it.
 */
export const BULK_FIRST_TOKEN_TIMEOUT_MS = 8_000;

/** OpenRouter lanes in the order of the bulk chain (`MODEL_CHAINS.bulk`); Vertex is not one of them. */
export function bulkOpenRouterLanes(): BulkOpenRouterLane[] {
  return MODEL_CHAINS.bulk.flatMap((stage) => {
    if (stage.provider !== 'openrouter') return [];
    const pins = BULK_LANE_PINS[stage.model];
    if (!pins) throw new Error(`Bulk lane ${stage.model} has no pinned hosts`);
    return [{ model: stage.model, ...pins }];
  });
}

export interface BulkLlmConfig {
  apiKey: string;
  /** OpenRouter lanes of the chain in order; the model and hosts live in code, not in the env. */
  lanes: readonly BulkOpenRouterLane[];
  /** Cap of one run id (for the worker: one UTC day of that worker, see `workerDayRunId`). */
  runUsd: number;
  /** Cap of the whole channel per UTC day, across every run id. */
  dayUsd: number;
  /** Cap of the whole channel per UTC calendar month (B580: was a lifetime total until 29.10). */
  monthUsd: number;
  perRequestUsd: number;
  batchEnabled: boolean;
  /** A streamed call with no first token by then is cut and goes to the next host. */
  firstTokenTimeoutMs: number;
}
/**
 * The env holds the switch and the spend caps. The chain (29.10: deepseek-v4-flash → glm-5.3-flash
 * → Vertex) is code: `OPENQAREER_BULK_LLM_MODEL`, `_PROVIDER`, `_QUANTIZATION` and the price
 * variables are no longer read. The month cap is `OPENQAREER_BULK_LLM_MONTH_USD`; a host that still
 * has only `OPENQAREER_BULK_LLM_TOTAL_USD` gets that value as the month cap.
 */
export function readBulkLlmConfig(env: NodeJS.ProcessEnv = process.env): BulkLlmConfig | null {
  if (env.OPENQAREER_BULK_LLM_ENABLED !== 'true') return null;
  const text = (key: string) => {
    const value = env[key]?.trim();
    if (!value) throw new Error(`Missing bulk configuration: ${key}`);
    return value;
  };
  const number = (key: string) => {
    const value = Number(text(key));
    if (!Number.isFinite(value) || value <= 0)
      throw new Error(`Invalid bulk configuration: ${key}`);
    return value;
  };
  return {
    apiKey: text('OPENQAREER_OPENROUTER_API_KEY'),
    lanes: bulkOpenRouterLanes(),
    runUsd: number('OPENQAREER_BULK_LLM_RUN_USD'),
    dayUsd: number('OPENQAREER_BULK_LLM_DAY_USD'),
    monthUsd: number(
      env.OPENQAREER_BULK_LLM_MONTH_USD?.trim()
        ? 'OPENQAREER_BULK_LLM_MONTH_USD'
        : 'OPENQAREER_BULK_LLM_TOTAL_USD',
    ),
    perRequestUsd: number('OPENQAREER_BULK_LLM_REQUEST_USD'),
    batchEnabled: env.OPENQAREER_BULK_LLM_BATCH_ENABLED === 'true',
    firstTokenTimeoutMs: env.OPENQAREER_BULK_LLM_FIRST_TOKEN_MS?.trim()
      ? number('OPENQAREER_BULK_LLM_FIRST_TOKEN_MS')
      : BULK_FIRST_TOKEN_TIMEOUT_MS,
  };
}
