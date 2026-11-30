import { CoachApiError } from '../../coach/apiClient';

/** Не дольше двух минут: дольше подборку не собирали ни разу (прод 30.11 — до 90 с). */
const MAX_ASKS = 40;
const DEFAULT_RETRY_MS = 3_000;

/** Ответ «подборка собирается» (B702): строк ещё нет, сервер просит спросить снова. */
async function buildingRetryMs(response: Response): Promise<number | null> {
  if (!response.ok) return null;
  try {
    const { meta } = (await response.clone().json()) as {
      meta?: { building?: unknown; retryAfterMs?: unknown };
    };
    if (meta?.building !== true) return null;
    return typeof meta.retryAfterMs === 'number' && meta.retryAfterMs > 0
      ? meta.retryAfterMs
      : DEFAULT_RETRY_MS;
  } catch {
    return null;
  }
}

function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * B702 (прод 30.11): без готового списка сервер больше не держит запрос 12 с до 503, а отвечает
 * «собираем». Экран остаётся на «Загружаем подборку…», пока список не собран.
 */
export async function untilListBuilt(
  ask: () => Promise<Response>,
  signal?: AbortSignal,
): Promise<Response> {
  for (let asked = 1; ; asked += 1) {
    const response = await ask();
    const retryMs = await buildingRetryMs(response);
    if (retryMs === null) return response;
    if (asked >= MAX_ASKS) {
      throw new CoachApiError(
        'Подборка ещё собирается. Обновите экран через минуту.',
        'vacancy_match_busy',
        true,
      );
    }
    await pause(retryMs, signal);
  }
}
