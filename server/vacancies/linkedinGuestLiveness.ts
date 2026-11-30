import { budgetedFetch, LinkedinPaused, type LinkedinGuestBudget } from './linkedinGuestBudget';
import { LINKEDIN_HEADERS } from './linkedinGuestSource';

/**
 * B797: закрытое объявление LinkedIn отвечает 200, поэтому проверка ссылки его не видит
 * (прод 30.11: 11 из 25 в верхе подборки закрыты). Читается гостевая страница объявления.
 */
export type LinkedinLivenessProbe = (
  url: string,
) => Promise<'open' | 'gone' | 'unknown' | 'blocked'>;

const POSTING_URL = 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/';
const POSTING_ID = /^https:\/\/(?:[a-z]+\.)?linkedin\.com\/jobs\/view\/(?:[^/?#]*-)?(\d+)/u;
const CLOSED_MARKER = 'closed-job__flavor--closed';
const CARD_MARKER = 'top-card-layout';
const TIMEOUT_MS = 20_000;

export function createLinkedinLivenessProbe(
  budget: LinkedinGuestBudget,
  linkedinFetch: typeof fetch = fetch,
): LinkedinLivenessProbe {
  const read = budgetedFetch(budget, 'guest', (input, init) =>
    // Срок отсчитывается от запроса: ожидание слота бюджета в него не входит.
    linkedinFetch(input, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }),
  );
  return async (url) => {
    const id = POSTING_ID.exec(url)?.[1];
    if (!id) return 'unknown';
    try {
      const response = await read(`${POSTING_URL}${id}`, { headers: { ...LINKEDIN_HEADERS } });
      if (response.status === 404 || response.status === 410) return 'gone';
      if (response.status === 429 || response.status === 999) return 'blocked';
      if (!response.ok) return 'unknown';
      const body = await response.text();
      if (body.includes(CLOSED_MARKER)) return 'gone';
      return body.includes(CARD_MARKER) ? 'open' : 'unknown';
    } catch (error: unknown) {
      // Пауза бюджета — не ответ об объявлении: очередь не тратится. Сбой сети — повтор через час.
      return error instanceof LinkedinPaused ? 'blocked' : 'unknown';
    }
  };
}
