import { useState } from 'react';
import { isTauriEnvironment } from '../../../../services/desktop/desktopBridge';
import { Button, ResultLine, StatusLine } from '../../kit';
import { pluralRu } from '../../responses/model/responseRow';
import { runEasyApplyInSession, type EasyApplyReport } from './easyApplyDesktop';
import { linkedinJobId, type EasyApplyPayload } from './easyApplyModel';

export type EasyApplyState =
  | { readonly kind: 'idle' | 'filling' }
  | { readonly kind: 'done' | 'error'; readonly text: string };

const WINDOW = 'в окне LinkedIn';

export function easyApplyText(report: EasyApplyReport): string {
  if (report.outcome === 'ready')
    return `Ответы в форме LinkedIn. Проверьте их и нажмите «Submit application» ${WINDOW}`;
  if (report.outcome === 'needs_candidate') {
    const noun = pluralRu(report.missing, ['вопрос', 'вопроса', 'вопросов']);
    return `Ответы в форме LinkedIn. Осталось ${report.missing} ${noun} — ответьте ${WINDOW} и отправьте`;
  }
  return 'Форма LinkedIn не заполнилась. Откройте вакансию и ответьте в ней';
}

export function EasyApplyLine({ state }: { readonly state: EasyApplyState }) {
  if (state.kind === 'done') return <ResultLine text={state.text} />;
  if (state.kind === 'error') return <StatusLine state="err" text={state.text} />;
  return null;
}

interface EasyApplyFillProps {
  readonly url: string | null;
  readonly payload: () => EasyApplyPayload;
  readonly primary: boolean;
}

/** B641: «Ответить в LinkedIn» — в .app ответы попадают в форму Easy Apply, отправляет кандидат. */
export function useEasyApplyFill({ url, payload, primary }: EasyApplyFillProps) {
  const [state, setState] = useState<EasyApplyState>({ kind: 'idle' });
  const jobId = isTauriEnvironment() ? linkedinJobId(url) : null;
  function fill(id: string) {
    setState({ kind: 'filling' });
    runEasyApplyInSession(id, payload())
      .then((report) =>
        setState({
          kind: report.outcome === 'failed' ? 'error' : 'done',
          text: easyApplyText(report),
        }),
      )
      .catch(() =>
        setState({
          kind: 'error',
          text: easyApplyText({ outcome: 'failed', failureCode: null, missing: 0 }),
        }),
      );
  }
  const button = jobId ? (
    <Button
      {...(primary ? { variant: 'primary' as const } : {})}
      icon="out"
      busy={state.kind === 'filling'}
      disabled={state.kind === 'filling'}
      onClick={() => fill(jobId)}
    >
      Ответить в LinkedIn
    </Button>
  ) : null;
  return { button, line: <EasyApplyLine state={state} /> };
}
