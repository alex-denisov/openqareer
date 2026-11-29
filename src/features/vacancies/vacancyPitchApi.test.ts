import { afterEach, describe, expect, it, vi } from 'vitest';
import { PITCH_DEADLINE_MS, requestVacancyPitch } from './vacancyPitchApi';
import * as connectorSession from '../connections/connectorSession';
import * as apiClient from '../coach/apiClient';

// Владелец 2026-09-20: «Подготовить отклик» в .app показывало «The string did
// not match the expected pattern» — голый `fetch('/api/…')` на tauri-origin
// не умеет относительных адресов и не несёт ни токена, ни Origin. Все запросы
// кабинета ходят через `apiFetch`; отклик — не исключение.
describe('requestVacancyPitch', () => {
  afterEach(() => vi.restoreAllMocks());

  it('goes through apiFetch with the pitch payload', async () => {
    const payload = {
      vacancyId: 'v-1',
      emailPitch: { subject: 's', body: 'b' },
      linkedInNote: 'n',
      atsCoverLetter: 'c',
      usedEvidenceIds: [],
      generatedAt: '2026-09-20T00:00:00.000Z',
    };
    const spy = vi
      .spyOn(apiClient, 'apiFetch')
      .mockResolvedValue(new Response(JSON.stringify({ data: payload }), { status: 200 }));

    const requestPayload = { tone: 'technical' as const, language: 'ru' as const };
    const result = await requestVacancyPitch('v-1', requestPayload);

    expect(result).toEqual(payload);
    expect(spy).toHaveBeenCalledWith(
      '/api/v1/candidate/vacancies/v-1/pitch',
      expect.objectContaining({ method: 'POST', body: JSON.stringify(requestPayload) }),
    );
  });

  it('surfaces the server message on failure', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue(
      new Response(
        JSON.stringify({ error: { message: 'Вакансия не найдена.', code: 'vacancy_not_found' } }),
        {
          status: 404,
        },
      ),
    );
    await expect(requestVacancyPitch('v-404')).rejects.toThrow('Вакансия не найдена.');
  });
});

// B787: в .app 1.1.303 шаг «Письмо» висел на «Собираем письмо…» больше 2 минут —
// промис native fetch не завершался. Запрос письма обязан закончиться ошибкой
// к дедлайну, а в журнале коннектора — начало и конец с длительностью.
describe('requestVacancyPitch deadline (B787)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('rejects with «Письмо не собралось» when the request never settles', async () => {
    vi.useFakeTimers();
    vi.spyOn(apiClient, 'apiFetch').mockReturnValue(new Promise(() => undefined));
    const pending = requestVacancyPitch('v-1');
    const outcome = expect(pending).rejects.toThrow('Письмо не собралось');
    await vi.advanceTimersByTimeAsync(PITCH_DEADLINE_MS);
    await outcome;
  });

  it('logs start and end with status and duration to the connector journal', async () => {
    const log = vi
      .spyOn(connectorSession, 'logConnectorDiagnostic')
      .mockImplementation(() => undefined);
    vi.spyOn(apiClient, 'apiFetch').mockResolvedValue(
      new Response(JSON.stringify({ data: { vacancyId: 'v-1' } }), { status: 200 }),
    );
    await requestVacancyPitch('v-1');
    expect(log).toHaveBeenCalledWith('pitch', 'start', undefined);
    expect(log).toHaveBeenCalledWith('pitch', 'end', expect.stringMatching(/^status=200 ms=\d+$/));
  });
});
