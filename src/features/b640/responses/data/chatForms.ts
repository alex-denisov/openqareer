import { useEffect, useState } from 'react';
import type { HhChatQuestionnaireMark } from '../../../../../shared/hhChatQuestionnaire';
import { listChatQuestionnaires } from '../../apply/data/hhChatQuestionnaireApi';

export type ChatForms = ReadonlyMap<string, HhChatQuestionnaireMark>;

const EMPTY: ChatForms = new Map();

/**
 * B807: анкеты из чатов hh.ru по id отклика. Дополняют список: не прочитались — строки
 * показываются без них.
 */
export function useChatForms(): ChatForms {
  const [forms, setForms] = useState<ChatForms>(EMPTY);
  useEffect(() => {
    const controller = new AbortController();
    listChatQuestionnaires(controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setForms(new Map(items.map((item) => [item.applicationId, item])));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return forms;
}
