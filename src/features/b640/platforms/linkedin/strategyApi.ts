import { apiFetch, readData } from '../../../coach/apiClient';
import type { LinkedinStrategy } from '../../../../../shared/linkedinStrategy';

const URL = '/api/v1/candidate/linkedin/strategy';

export const getStrategy = async (signal?: AbortSignal): Promise<LinkedinStrategy> =>
  readData<LinkedinStrategy>(await apiFetch(URL, { signal }));

export const saveStrategy = async (strategy: LinkedinStrategy): Promise<LinkedinStrategy> =>
  readData<LinkedinStrategy>(
    await apiFetch(URL, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(strategy),
    }),
  );
