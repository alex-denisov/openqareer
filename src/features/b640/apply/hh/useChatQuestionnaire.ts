import { useCallback, useEffect, useRef, useState } from 'react';
import type { HhChatQuestionnaire } from '../../../../../shared/hhChatQuestionnaire';
import { openExternalLink } from '../../../../services/desktop/openExternalLink';
import { apiErrorMessage } from '../../../coach/apiClient';
import { useAsync, type AsyncState } from '../../responses/data/useAsync';
import {
  getChatQuestionnaire,
  markChatSubmitted,
  saveChatAnswers,
} from '../data/hhChatQuestionnaireApi';
import { answersOf, copyText, draftOf, type AnswerDraft } from '../model/formModel';
import { hhChatAnswerPlacer, type HhChatAnswerPlacer } from './hhChatReading';

export type ChatSendMark =
  | { readonly kind: 'idle' | 'busy' }
  | { readonly kind: 'done'; readonly placed: boolean }
  | { readonly kind: 'error'; readonly text: string };

export interface ChatQuestionnaireState {
  readonly state: AsyncState<HhChatQuestionnaire>;
  readonly reload: () => void;
  readonly draft: AnswerDraft;
  readonly setAnswer: (questionId: string, text: string) => void;
  /** Сохранить ответы: при уходе из поля. */
  readonly save: () => void;
  readonly saveError: string | null;
  readonly sent: ChatSendMark;
  /** Кнопка кандидата «Отправить анкету». */
  readonly send: () => void;
}

const SAVE_FAILED = 'Ответы не сохранились. Повторите.';
const SEND_FAILED = 'Ответы не отправились. Повторите.';

/** Ответы в чат: вставить в поле чата в приложении, иначе скопировать и открыть чат. */
async function deliver(
  form: HhChatQuestionnaire,
  text: string,
  placer: HhChatAnswerPlacer,
): Promise<boolean> {
  if (form.chatUrl && (await placer.place(form.chatUrl, text)) === 'placed') return true;
  await navigator.clipboard.writeText(text);
  if (form.chatUrl) await openExternalLink(form.chatUrl);
  return false;
}

/** B807: анкета из чата отклика hh.ru — загрузка, черновик ответов, отправка кандидатом. */
export function useChatQuestionnaire(
  applicationId: string,
  placer: HhChatAnswerPlacer = hhChatAnswerPlacer,
): ChatQuestionnaireState {
  const { state, reload } = useAsync(
    useCallback(
      (signal: AbortSignal) => getChatQuestionnaire(applicationId, signal),
      [applicationId],
    ),
    'Анкета не загрузилась.',
  );
  const form = state.data;
  const [draft, setDraft] = useState<AnswerDraft>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [sent, setSent] = useState<ChatSendMark>({ kind: 'idle' });
  // Сохранения идут по одному: поздний ответ сервера не затирает более свежий набор.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (form) setDraft(draftOf(form));
  }, [form]);

  const save = (next: AnswerDraft = draft) => {
    queue.current = queue.current
      .then(() => saveChatAnswers(applicationId, answersOf(next)))
      .then(() => setSaveError(null))
      .catch((reason: unknown) => setSaveError(apiErrorMessage(reason, SAVE_FAILED)));
  };

  const send = () => {
    if (!form) return;
    setSent({ kind: 'busy' });
    save();
    queue.current = queue.current
      .then(() => deliver(form, copyText(form.questions, draft), placer))
      .then(async (placed) => {
        await markChatSubmitted(applicationId);
        setSent({ kind: 'done', placed });
      })
      .catch((reason: unknown) =>
        setSent({ kind: 'error', text: apiErrorMessage(reason, SEND_FAILED) }),
      );
  };

  return {
    state,
    reload,
    draft,
    setAnswer: (questionId, text) => setDraft((current) => ({ ...current, [questionId]: text })),
    save: () => save(),
    saveError,
    sent: form?.submittedAt && sent.kind === 'idle' ? { kind: 'done', placed: true } : sent,
    send,
  };
}
