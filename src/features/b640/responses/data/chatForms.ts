import { useEffect, useMemo, useState } from 'react';
import type { HhChatQuestionnaireMark } from '../../../../../shared/hhChatQuestionnaire';
import { hhVacancyIdFromUrl } from '../../../../../shared/hhCandidateSession';
import { isTauriEnvironment } from '../../../../services/desktop/desktopBridge';
import type { ApplicationView } from '../../../applications/applicationsApi';
import { listChatQuestionnaires, saveChatForm } from '../../apply/data/hhChatQuestionnaireApi';
import { readChatFormsInApp, type HhChatTarget } from '../../apply/hh/hhChatReading';

export type ChatForms = ReadonlyMap<string, HhChatQuestionnaireMark>;

const EMPTY: ChatForms = new Map();
/** Анкета приходит в чат отправленного отклика, пока процесс идёт. */
const OPEN_STAGES: ReadonlySet<string> = new Set(['applied', 'responded', 'interview']);

/** Отклики hh.ru, чьи чаты приложение может прочитать. */
export function chatTargets(applications: readonly ApplicationView[]): readonly HhChatTarget[] {
  return applications.flatMap((application) => {
    const hhVacancyId = hhVacancyIdFromUrl(application.vacancy?.url);
    return hhVacancyId && OPEN_STAGES.has(application.stage)
      ? [{ applicationId: application.id, hhVacancyId }]
      : [];
  });
}

/** В приложении: анкеты из чатов hh.ru встают на сервер; `true` — нашлась хоть одна. */
async function scanChats(targets: readonly HhChatTarget[]): Promise<boolean> {
  if (!isTauriEnvironment() || targets.length === 0) return false;
  const found = await readChatFormsInApp(targets);
  for (const item of found) await saveChatForm(item.applicationId, item.form);
  return found.length > 0;
}

/**
 * B807: анкеты из чатов hh.ru по id отклика. Дополняют список: не прочитались — строки
 * показываются без них. В приложении чаты откликов читаются один раз за показ списка.
 */
export function useChatForms(applications: readonly ApplicationView[] | null): ChatForms {
  const [forms, setForms] = useState<ChatForms>(EMPTY);
  const targets = useMemo(() => chatTargets(applications ?? []), [applications]);
  const key = targets.map((target) => target.applicationId).join(',');
  useEffect(() => {
    const controller = new AbortController();
    const list = () =>
      listChatQuestionnaires(controller.signal)
        .then((items) => {
          if (!controller.signal.aborted) {
            setForms(new Map(items.map((item) => [item.applicationId, item])));
          }
        })
        .catch(() => undefined);
    void list()
      .then(() => scanChats(targets))
      .then((found) => (found && !controller.signal.aborted ? list() : undefined))
      .catch(() => undefined);
    return () => controller.abort();
    // Проход один на набор откликов, а не на каждую перерисовку списка.
  }, [key]);
  return forms;
}
