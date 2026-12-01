import { invokeDesktopCommand } from '../../../../services/desktop/desktopBridge';
import type { EasyApplyPayload } from './easyApplyModel';

export interface EasyApplyReport {
  /**
   * `ready` — форма заполнена до «Submit application»; `sent` — LinkedIn принял отклик после
   * подтверждения кандидата; `needs_candidate` — остались вопросы.
   */
  readonly outcome: 'ready' | 'sent' | 'needs_candidate' | 'failed';
  readonly failureCode: string | null;
  readonly missing: number;
}

/** Ответы в форме Easy Apply в окне LinkedIn приложения; `submit` — только по нажатию кандидата. */
export async function runEasyApplyInSession(
  jobId: string,
  payload: EasyApplyPayload & { readonly submit: boolean },
): Promise<EasyApplyReport> {
  const report = await invokeDesktopCommand<EasyApplyReport>('run_linkedin_easy_apply', {
    request: { jobId, ...payload },
  });
  if (!report) throw new Error('desktop_unavailable');
  return report;
}
