// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, type Mounted } from '../kit/testDom';
import { useVoiceInput, type VoiceInput } from './useVoiceInput';

const bridge = vi.hoisted(() => ({
  canRecordInApp: vi.fn(),
  recordingPermissions: vi.fn(),
  requestRecordingPermissions: vi.fn(),
}));
vi.mock('../interview/data/recordingBridge', () => bridge);
const dictation = vi.hoisted(() => ({
  beginAppDictation: vi.fn(),
  finishAppDictation: vi.fn(),
  discardAppDictation: vi.fn(),
}));
vi.mock('./appDictation', () => dictation);
vi.mock('./recordingFeature', () => ({ interviewRecordingEnabled: async () => true }));
vi.mock('../consultant/useDictation', () => ({
  speechSupported: () => false,
  useExpiry: (shown: boolean, setShown: (shown: boolean) => void) => {
    useEffect(() => {
      if (!shown) return undefined;
      const timer = setTimeout(() => setShown(false), 4_000);
      return () => clearTimeout(timer);
    }, [shown, setShown]);
  },
  useDictation: () => ({
    supported: false,
    recording: false,
    settling: false,
    denied: false,
    start: () => undefined,
    stop: () => undefined,
  }),
}));

const CREATED = { recordingId: 'dict-1', uploadUrl: 'https://x/segments', headers: {} };
let view: Mounted | null = null;
let current: VoiceInput | null = null;
const texts: string[] = [];

function Probe() {
  current = useVoiceInput((text) => texts.push(text));
  return null;
}

async function render() {
  await act(async () => {
    view = mount(<Probe />);
  });
  return () => current as VoiceInput;
}

beforeEach(() => {
  texts.length = 0;
  vi.clearAllMocks();
  bridge.canRecordInApp.mockReturnValue(true);
  bridge.recordingPermissions.mockResolvedValue({
    supported: true,
    microphone: true,
    screen: false,
  });
  bridge.requestRecordingPermissions.mockResolvedValue({
    supported: true,
    microphone: true,
    screen: false,
  });
  dictation.beginAppDictation.mockResolvedValue(CREATED);
  dictation.finishAppDictation.mockResolvedValue('перенесли кластеры');
});

afterEach(() => {
  view?.unmount();
  view = null;
});

describe('голосовой ввод в .app без распознавания речи браузером', () => {
  it('в .app с записью разговоров голос предлагается', async () => {
    const state = await render();
    expect(state().supported).toBe(true);
  });

  it('запись с микрофона, после «Стоп» текст дописывается к полю', async () => {
    const state = await render();
    await act(async () => state().start('Мы'));
    // Только микрофон: окна «Запись экрана» у диктовки нет.
    expect(bridge.requestRecordingPermissions).toHaveBeenCalledWith('mic');
    expect(state().recording).toBe(true);
    await act(async () => state().stop());
    expect(dictation.finishAppDictation).toHaveBeenCalledWith('dict-1', expect.any(AbortSignal));
    expect(texts).toEqual(['Мы перенесли кластеры']);
    expect([state().recording, state().settling, state().failure]).toEqual([false, false, null]);
  });

  it('нет доступа к микрофону — «mic», запись не создаётся', async () => {
    bridge.requestRecordingPermissions.mockResolvedValue({
      supported: true,
      microphone: false,
      screen: false,
    });
    const state = await render();
    await act(async () => state().start(''));
    expect(state().failure).toBe('mic');
    expect(state().denied).toBe(true);
    expect(dictation.beginAppDictation).not.toHaveBeenCalled();
  });

  it('не распозналось — «speech», текст поля не трогается', async () => {
    dictation.finishAppDictation.mockRejectedValue(new Error('speech_empty'));
    const state = await render();
    await act(async () => state().start('Мы'));
    await act(async () => state().stop());
    expect(state().failure).toBe('speech');
    expect(texts).toEqual([]);
  });

  it('разрешения приходят строками из .app: «denied» — это «mic», «granted» — запись', async () => {
    bridge.requestRecordingPermissions.mockResolvedValue({
      supported: true,
      microphone: 'denied',
      screen: 'denied',
    });
    const state = await render();
    await act(async () => state().start(''));
    expect(state().failure).toBe('mic');
    expect(dictation.beginAppDictation).not.toHaveBeenCalled();
    bridge.requestRecordingPermissions.mockResolvedValue({
      supported: true,
      microphone: 'granted',
      screen: 'denied',
    });
    await act(async () => state().start(''));
    expect([state().recording, state().failure]).toEqual([true, null]);
  });

  it('запись не началась — «record», а не «нет доступа»', async () => {
    dictation.beginAppDictation.mockRejectedValue('start_capture: not running');
    const state = await render();
    await act(async () => state().start(''));
    expect([state().failure, state().denied]).toEqual(['record', false]);
    expect(state().notice).toBe('Запись не началась');
  });

  it('.app отказал из-за разрешения при старте — «mic»', async () => {
    dictation.beginAppDictation.mockRejectedValue('microphone_permission');
    const state = await render();
    await act(async () => state().start(''));
    expect([state().failure, state().denied]).toEqual(['mic', true]);
  });

  it('строка об отказе гаснет через четыре секунды, «Голосом» можно выбрать снова', async () => {
    vi.useFakeTimers();
    dictation.beginAppDictation.mockRejectedValue('microphone_permission');
    const state = await render();
    await act(async () => state().start(''));
    await act(async () => {
      vi.advanceTimersByTime(4_000);
    });
    expect([state().failure, state().denied, state().notice]).toEqual(['mic', false, null]);
    vi.useRealTimers();
  });

  it('уход с экрана во время записи останавливает микрофон', async () => {
    dictation.discardAppDictation.mockResolvedValue(undefined);
    const state = await render();
    await act(async () => state().start(''));
    await act(async () => view?.unmount());
    view = null;
    expect(dictation.discardAppDictation).toHaveBeenCalledWith('dict-1');
  });

  it('вне .app голосового ввода нет', async () => {
    bridge.canRecordInApp.mockReturnValue(false);
    const state = await render();
    expect(state().supported).toBe(false);
  });
});
