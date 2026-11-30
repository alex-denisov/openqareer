import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.fn();
const invokeDesktopCommand = vi.fn();

vi.mock('../../../coach/apiClient', () => ({
  apiFetch: (...args: unknown[]) => apiFetch(...args),
  readDataObject: async (response: Response) => ((await response.json()) as { data: object }).data,
}));
vi.mock('../../../../services/desktop/desktopBridge', () => ({
  invokeDesktopCommand: (...args: unknown[]) => invokeDesktopCommand(...args),
  isTauriEnvironment: () => true,
}));

import { startRecording } from './recordingBridge';

const created = { recordingId: 'rec-1', uploadUrl: 'https://x/rec-1', headers: {} };
const json = (data: object) => new Response(JSON.stringify({ data }), { status: 200 });

describe('startRecording (i04b)', () => {
  beforeEach(() => {
    apiFetch.mockReset();
    invokeDesktopCommand.mockReset();
  });

  it('удаляет запись на сервере, если .app не начал запись, и отдаёт код ошибки', async () => {
    apiFetch.mockResolvedValueOnce(json(created)).mockResolvedValueOnce(json({ deleted: true }));
    invokeDesktopCommand.mockRejectedValueOnce(new Error('start_capture: declined'));
    await expect(startRecording('app-1', 'iv-1')).rejects.toThrow('start_capture');
    expect(apiFetch).toHaveBeenLastCalledWith('/api/v1/candidate/recordings/rec-1', {
      method: 'DELETE',
    });
  });

  it('ошибка удаления не подменяет код старта', async () => {
    apiFetch.mockResolvedValueOnce(json(created)).mockRejectedValueOnce(new Error('offline'));
    invokeDesktopCommand.mockRejectedValueOnce(new Error('microphone_permission'));
    await expect(startRecording('app-1', 'iv-1')).rejects.toThrow('microphone_permission');
  });

  it('при удачном старте запись не удаляется', async () => {
    apiFetch.mockResolvedValueOnce(json(created));
    invokeDesktopCommand.mockResolvedValueOnce({ recordingId: 'rec-1' });
    await expect(startRecording('app-1', 'iv-1')).resolves.toEqual(created);
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });
});
