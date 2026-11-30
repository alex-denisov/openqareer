import { useCallback, useEffect, useRef, useState } from 'react';
import {
  speechSupported,
  useDictation,
  useExpiry,
  type FieldDictation,
} from '../consultant/useDictation';
import {
  canRecordInApp,
  recordingPermissions,
  requestRecordingPermissions,
  type CreatedRecording,
} from '../interview/data/recordingBridge';
import type { ComposerDictation } from '../kit/Composer';
import { beginAppDictation, discardAppDictation, finishAppDictation } from './appDictation';
import { VOICE_FAILURE_TEXT } from './failureText';
import { interviewRecordingEnabled } from './recordingFeature';

/** `mic` — нет доступа к микрофону; `record` — не началась запись; `speech` — не распознана. */
export type VoiceFailure = FieldDictation['failure'];

export interface VoiceInput extends ComposerDictation {
  readonly failure: VoiceFailure;
  /** Ждём доступ к микрофону: запись ещё не идёт, но уже начата. */
  readonly starting?: boolean;
}

type AppPhase = 'idle' | 'starting' | 'listening' | 'transcribing';

/**
 * Диктовка в .app пишет только микрофон (запись `mic` B758 #930, разрешения `mic` #942):
 * без звука компьютера и окна «Запись экрана». Фронтенд .app собирается вместе с нативной
 * частью, поэтому сборка без этих режимов этот код не получит.
 */
export const APP_MIC_ONLY_READY = true;

const joined = (base: string, text: string) => [base.trimEnd(), text].filter(Boolean).join(' ');

function useAppSupport(): boolean {
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    if (!APP_MIC_ONLY_READY || !canRecordInApp()) return undefined;
    let alive = true;
    // Диктовка в .app идёт через запись B642: нет записи на сервере — нет и голоса.
    void interviewRecordingEnabled()
      .then(async (on) => on && (await recordingPermissions()).supported)
      .then((found) => alive && setSupported(found))
      .catch(() => alive && setSupported(false));
    return () => {
      alive = false;
    };
  }, []);
  return supported;
}

/** Нет разрешения на микрофон — отдельно от записи, не начавшейся по другой причине. */
const startFailure = (error: unknown): VoiceFailure =>
  String(error).includes('microphone_permission') ? 'mic' : 'record';

async function askMicrophone(): Promise<void> {
  // .app отвечает строкой 'granted' | 'denied' | 'undetermined': «denied» — не «да».
  const microphone: unknown = (await requestRecordingPermissions('mic')).microphone;
  if (microphone !== true && microphone !== 'granted') throw new Error('microphone_permission');
}

/** Отказ и строка о нём: строка гаснет сама, чтобы «Голосом» можно было выбрать снова. */
function useAppFailure() {
  const [failure, setFailure] = useState<VoiceFailure>(null);
  const [shown, setShown] = useState(false);
  useExpiry(shown, setShown);
  const report = useCallback((next: VoiceFailure) => {
    setFailure(next);
    setShown(next !== null);
  }, []);
  const denied = shown && failure === 'mic';
  const notice = shown && failure && failure !== 'mic' ? VOICE_FAILURE_TEXT[failure] : null;
  return { failure, denied, notice, report };
}

type Taken = { readonly created: CreatedRecording; readonly base: string };

/** Идущая запись и отмена: уход с экрана выключает микрофон. */
function useAppRecordingRef() {
  const current = useRef<Taken | null>(null);
  const aborter = useRef(new AbortController());
  useEffect(() => {
    const mounted = new AbortController();
    aborter.current = mounted;
    return () => {
      mounted.abort();
      const left = current.current;
      current.current = null;
      if (left) void discardAppDictation(left.created.recordingId);
    };
  }, []);
  return { current, aborter };
}

/** Диктовка в .app: запись с микрофона, текст приходит после «Стоп» (решение 22.11). */
function useAppDictation(onText: (text: string) => void): VoiceInput {
  const supported = useAppSupport();
  const [phase, setPhase] = useState<AppPhase>('idle');
  const { failure, denied, notice, report } = useAppFailure();
  const { current, aborter } = useAppRecordingRef();

  const start = useCallback(
    async (currentText: string) => {
      const { signal } = aborter.current;
      report(null);
      setPhase('starting');
      try {
        await askMicrophone();
        const created = await beginAppDictation();
        if (signal.aborted) return void discardAppDictation(created.recordingId);
        current.current = { created, base: currentText };
        setPhase('listening');
      } catch (error) {
        report(startFailure(error));
        setPhase('idle');
      }
    },
    [aborter, current, report],
  );

  const stop = useCallback(async () => {
    const { signal } = aborter.current;
    const taken = current.current;
    current.current = null;
    if (!taken) return;
    setPhase('transcribing');
    try {
      const text = await finishAppDictation(taken.created.recordingId, signal);
      onText(joined(taken.base, text));
    } catch {
      if (!signal.aborted) report('speech');
    } finally {
      if (!signal.aborted) setPhase('idle');
    }
  }, [aborter, current, onText, report]);

  return {
    supported,
    recording: phase === 'listening',
    settling: phase === 'transcribing',
    denied,
    notice,
    failure,
    starting: phase === 'starting',
    start: (text) => void start(text),
    stop: () => void stop(),
  };
}

/**
 * Голосовой ввод ответа для i02 и i03 (общий с A2): браузер распознаёт речь сам, в .app
 * без распознавания — запись B642 и расшифровка на сервере. Форма — как у `useDictation`.
 */
export function useVoiceInput(onText: (text: string) => void): VoiceInput {
  const [browser] = useState(speechSupported);
  const dictation = useDictation(onText);
  const app = useAppDictation(onText);
  return browser ? dictation : app;
}
