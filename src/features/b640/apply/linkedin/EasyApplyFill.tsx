import { useState } from 'react';
import { isTauriEnvironment } from '../../../../services/desktop/desktopBridge';
import { Button, ResultLine, StatusLine } from '../../kit';
import { pluralRu } from '../../responses/model/responseRow';
import { runEasyApplyInSession, type EasyApplyReport } from './easyApplyDesktop';
import { linkedinJobId, type EasyApplyPayload } from './easyApplyModel';

export type EasyApplyState =
  | { readonly kind: 'idle' | 'filling' | 'sending' }
  | {
      readonly kind: 'done' | 'error';
      readonly text: string;
      readonly outcome?: EasyApplyReport['outcome'];
    };

const WINDOW = 'в окне LinkedIn';

/** Что текст говорит кандидату; `sending` — ответ на «Отправить в LinkedIn». */
export function easyApplyText(report: EasyApplyReport, sending = false): string {
  if (report.outcome === 'sent') return 'Отклик отправлен в LinkedIn';
  if (report.outcome === 'ready')
    return `Ответы в форме LinkedIn. Проверьте их ${WINDOW} и нажмите «Отправить в LinkedIn»`;
  if (report.outcome === 'needs_candidate') {
    const noun = pluralRu(report.missing, ['вопрос', 'вопроса', 'вопросов']);
    return `Ответы в форме LinkedIn. Осталось ${report.missing} ${noun} — ответьте ${WINDOW} и отправьте`;
  }
  return sending
    ? 'Отклик не отправился. Откройте вакансию и отправьте в ней'
    : 'Форма LinkedIn не заполнилась. Откройте вакансию и ответьте в ней';
}

/** Следующее действие: заполнить форму или, когда она готова, отправить её. */
export function easyApplyAction(state: EasyApplyState): 'fill' | 'send' {
  return state.kind === 'done' && state.outcome === 'ready' ? 'send' : 'fill';
}

export function EasyApplyLine({ state }: { readonly state: EasyApplyState }) {
  if (state.kind === 'done' && state.outcome !== 'sent') return <ResultLine text={state.text} />;
  if (state.kind === 'error') return <StatusLine state="err" text={state.text} />;
  return null;
}

interface EasyApplyFillProps {
  readonly url: string | null;
  readonly payload: () => EasyApplyPayload;
  readonly primary: boolean;
  /** LinkedIn принял отклик: отметить его отправленным. */
  readonly onSent: () => void;
}

const FAILED: EasyApplyReport = { outcome: 'failed', failureCode: null, missing: 0 };

/**
 * B641: «Ответить в LinkedIn» — в .app ответы попадают в форму Easy Apply; когда форма готова,
 * «Отправить в LinkedIn» нажимает в ней «Submit application» по подтверждению кандидата.
 */
export function useEasyApplyFill({ url, payload, primary, onSent }: EasyApplyFillProps) {
  const [state, setState] = useState<EasyApplyState>({ kind: 'idle' });
  const jobId = isTauriEnvironment() ? linkedinJobId(url) : null;
  const action = easyApplyAction(state);
  function run(id: string, submit: boolean) {
    setState({ kind: submit ? 'sending' : 'filling' });
    const report = (value: EasyApplyReport) => {
      setState({
        kind: value.outcome === 'failed' ? 'error' : 'done',
        outcome: value.outcome,
        text: easyApplyText(value, submit),
      });
      if (value.outcome === 'sent') onSent();
    };
    runEasyApplyInSession(id, { ...payload(), submit })
      .then(report)
      .catch(() => report(FAILED));
  }
  const busy = state.kind === 'filling' || state.kind === 'sending';
  const button = jobId ? (
    <Button
      {...(primary || action === 'send' ? { variant: 'primary' as const } : {})}
      icon="out"
      busy={busy}
      disabled={busy}
      onClick={() => run(jobId, action === 'send')}
    >
      {action === 'send' ? 'Отправить в LinkedIn' : 'Ответить в LinkedIn'}
    </Button>
  ) : null;
  return { button, line: <EasyApplyLine state={state} /> };
}
