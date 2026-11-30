import { describe, expect, it, vi } from 'vitest';
import { createLinkedinGuestBudget } from './linkedinGuestBudget';
import { createLinkedinLivenessProbe } from './linkedinGuestLiveness';

const URL_ = 'https://www.linkedin.com/jobs/view/4488623300';
// Разметка гостевой страницы вакансии, прод 30.11.
const CARD = '<section class="top-card-layout"><h2>Head of IT</h2></section>';
const CLOSED = `${CARD}<figcaption class="closed-job__flavor--closed">No longer accepting applications</figcaption>`;

function probeOf(status: number, body: string) {
  // `Response` не создаётся со статусом 999, которым отвечает LinkedIn.
  const fetcher = vi.fn(async () => ({
    status,
    ok: status >= 200 && status < 300,
    text: async () => body,
  }));
  const budget = createLinkedinGuestBudget({ baseGapMs: 0 });
  return {
    probe: createLinkedinLivenessProbe(budget, fetcher as unknown as typeof fetch),
    fetcher,
    budget,
  };
}

describe('B797: гостевая проверка вакансии LinkedIn', () => {
  it.each([
    ['приём откликов закрыт', 200, CLOSED, 'gone'],
    ['объявление удалено', 404, '', 'gone'],
    ['карточка открыта', 200, CARD, 'open'],
    ['стена входа без карточки', 200, '<html>Sign in</html>', 'unknown'],
    ['отказ площадки', 999, '', 'blocked'],
  ] as const)('%s', async (_name, status, body, verdict) => {
    await expect(probeOf(status, body).probe(URL_)).resolves.toBe(verdict);
  });

  it('читает гостевой адрес объявления по номеру из ссылки', async () => {
    const { probe, fetcher } = probeOf(200, CARD);
    await probe('https://www.linkedin.com/jobs/view/head-of-it-at-acme-4488623300?trk=x');
    expect(String((fetcher.mock.calls[0] as unknown[])[0])).toBe(
      'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/4488623300',
    );
  });

  it('чужая ссылка не читается', async () => {
    const { probe, fetcher } = probeOf(200, CARD);
    await expect(probe('https://example.com/jobs/view/1')).resolves.toBe('unknown');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('429 ставит паузу общему бюджету, следующий запрос не уходит', async () => {
    const { probe, fetcher, budget } = probeOf(429, '');
    await expect(probe(URL_)).resolves.toBe('blocked');
    expect(budget.isPaused()).toBe(true);
    await expect(probe(URL_)).resolves.toBe('blocked');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
