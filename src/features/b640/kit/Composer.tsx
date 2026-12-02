import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import { fitComposerHeight } from './composerFit';
import { Icon } from './Icon';

/** Диктовка в поле ввода: её ведёт владелец, панель показывает состояние и зовёт начало и конец. */
export interface ComposerDictation {
  /** Браузер умеет распознавать речь: иначе микрофона в поле нет. */
  readonly supported: boolean;
  readonly recording: boolean;
  /** Запись остановлена, последние слова ещё дописываются в поле. */
  readonly settling: boolean;
  /** Показать «Нет доступа к микрофону». */
  readonly denied: boolean;
  /** Другой отказ голосового ввода: запись не началась или не распознана (.app). */
  readonly notice?: string | null;
  /** Начать запись: сказанное дописывается к тексту поля (нужен управляемый `text`). */
  readonly start: (currentText: string) => void;
  readonly stop: () => void;
}

export interface ComposerProps {
  /** Скрытая подпись поля для экранного чтеца. */
  readonly label: string;
  readonly placeholder: string;
  readonly onSubmit: (text: string) => void;
  /** Отправка ждёт; набранное остаётся в поле. */
  readonly busy?: boolean;
  /** Текст ведёт владелец (диктовка, возврат текста после сбоя); вместе с `onText`. */
  readonly text?: string;
  readonly onText?: (text: string) => void;
  /** Ввод закрыт: содержимое строки над полем (`p.cmp-line`), поле и отправка недоступны. */
  readonly closed?: ReactNode;
  readonly dictation?: ComposerDictation;
}

interface SendButtonProps {
  readonly busy: boolean;
  readonly off: boolean;
}

function SendButton({ busy, off }: SendButtonProps) {
  return (
    <button
      className="cmp-send"
      type="submit"
      aria-label="Отправить"
      aria-busy={busy || undefined}
      disabled={off}
    >
      <span className="cmp-dot">
        <Icon name="send" className="cmp-i-send" />
      </span>
    </button>
  );
}

interface MicButtonProps {
  readonly dictation: ComposerDictation;
  readonly text: string;
  readonly off: boolean;
}

/** Микрофон внутри поля, справа у нижнего края: начинает и останавливает диктовку. */
function MicButton({ dictation, text, off }: MicButtonProps) {
  const { recording, settling } = dictation;
  return (
    <button
      className={recording ? 'cmp-mic is-rec' : 'cmp-mic'}
      type="button"
      aria-label={recording ? 'Остановить диктовку' : 'Надиктовать'}
      aria-pressed={recording}
      disabled={off || settling}
      onClick={() => (recording ? dictation.stop() : dictation.start(text))}
    >
      <Icon name="mic" />
    </button>
  );
}

function VoiceToast({
  denied,
  notice,
}: {
  readonly denied: boolean;
  readonly notice?: string | null;
}) {
  const text = denied ? 'Нет доступа к микрофону' : notice;
  return (
    <div className="cmp-toast-wrap" role="status">
      {text ? (
        <p className="cmp-toast">
          <Icon name={denied ? 'micoff' : 'warn'} />
          {text}
        </p>
      ) : null}
    </div>
  );
}

/** Enter отправляет, Shift+Enter — перенос строки. */
function submitOnEnter(event: KeyboardEvent<HTMLTextAreaElement>, send: () => void): void {
  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
  event.preventDefault();
  send();
}

/** Текст поля: свой или владельца; высота поля идёт за текстом (до 7 строк). */
function useComposerText(text: string | undefined, onText: ((text: string) => void) | undefined) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [own, setOwn] = useState('');
  const value = text ?? own;
  useEffect(() => {
    if (area.current) fitComposerHeight(area.current);
  }, [value]);
  return { area, value, setValue: text === undefined ? setOwn : (onText ?? setOwn) };
}

/**
 * Обводка поля только при переходе с клавиатуры: мышь и касание её не включают (решение владельца 02.12).
 * Текстовое поле всегда подходит под `:focus-visible`, поэтому способ фокуса ведём сами.
 */
function useKeyboardRing() {
  const pointer = useRef(false);
  const [ring, setRing] = useState(false);
  return {
    ring,
    handlers: {
      onPointerDown: () => {
        pointer.current = true;
      },
      onFocus: () => setRing(!pointer.current),
      onBlur: () => {
        pointer.current = false;
        setRing(false);
      },
    },
  };
}

function formClass(hasText: boolean, off: boolean): string {
  return ['compose', 'cmp', hasText ? 'has-text' : '', off ? 'is-off' : '']
    .filter(Boolean)
    .join(' ');
}

/**
 * Панель ввода (макет K1): поле от одной до семи строк с микрофоном внутри, отправка снаружи,
 * закрытый ввод со строкой над полем (K3), запись (K1b), «Нет доступа к микрофону» (K3b).
 */
export function Composer(props: ComposerProps) {
  const { label, placeholder, onSubmit, busy = false, closed, dictation } = props;
  const id = useId();
  const { area, value, setValue } = useComposerText(props.text, props.onText);
  const { ring, handlers } = useKeyboardRing();
  const off = closed !== undefined && closed !== null && closed !== false;
  const recording = dictation?.recording ?? false;

  function send(event?: FormEvent) {
    event?.preventDefault();
    if (off || dictation?.settling) return;
    if (recording) return dictation?.stop();
    const text = value.trim();
    if (busy || !text) return;
    onSubmit(text);
    setValue('');
  }

  return (
    <form className={formClass(Boolean(value), off)} onSubmit={send}>
      {off ? (
        <p className="cmp-line" role="status">
          {closed}
        </p>
      ) : null}
      <label className="vh" htmlFor={id}>
        {label}
      </label>
      <div className="cmp-row">
        <div className={ring ? 'cmp-field is-ring' : 'cmp-field'} {...handlers}>
          <textarea
            ref={area}
            className="cmp-in"
            id={id}
            rows={1}
            placeholder={placeholder}
            value={value}
            disabled={off}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => submitOnEnter(event, send)}
          />
          {dictation?.supported ? <MicButton dictation={dictation} text={value} off={off} /> : null}
        </div>
        <SendButton busy={busy} off={off} />
      </div>
      <VoiceToast denied={dictation?.denied ?? false} notice={dictation?.notice} />
    </form>
  );
}
