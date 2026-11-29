import { invokeDesktopCommand } from '../../../../services/desktop/desktopBridge';
import type { EasyApplyPayload } from './easyApplyModel';

export interface EasyApplyReport {
  /** `ready` — форма заполнена до «Submit application»; `needs_candidate` — остались вопросы. */
  readonly outcome: 'ready' | 'needs_candidate' | 'failed';
  readonly failureCode: string | null;
  readonly missing: number;
}

/** Ответы в форме Easy Apply в окне LinkedIn приложения. Отправку нажимает кандидат. */
export async function runEasyApplyInSession(
  jobId: string,
  payload: EasyApplyPayload,
): Promise<EasyApplyReport> {
  const report = await invokeDesktopCommand<EasyApplyReport>('run_linkedin_easy_apply', {
    request: { jobId, ...payload },
  });
  if (!report) throw new Error('desktop_unavailable');
  return report;
}
