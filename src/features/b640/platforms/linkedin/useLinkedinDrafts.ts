import { DraftApiError, listDrafts, type LinkedinDraft } from '../../../today/linkedinDraftApi';
import { useLoad } from '../../today/useLoad';

const LIST_LIMIT = 50;

/** Черновики постов и комментариев: сервер отдаёт до 50 последних, экран показывает по 20. */
const readDrafts = (): Promise<readonly LinkedinDraft[]> => listDrafts(LIST_LIMIT);

export function useLinkedinDrafts() {
  return useLoad(readDrafts);
}

/** Понятный текст ошибки черновика; сервер уже пишет по-русски про лимиты. */
export function draftErrorText(error: unknown): string {
  if (error instanceof DraftApiError && error.status !== 500 && error.message) return error.message;
  return 'Черновик не получился';
}
