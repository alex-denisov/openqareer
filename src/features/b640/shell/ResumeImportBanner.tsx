import { useEffect } from 'react';
import { resetResumeImport, useResumeImport } from '../profile/resumeImportStore';
import { Icon } from '../kit/Icon';
import { StatusLine } from '../kit/ResultLine';
import { buildNodePath } from '../routes';
import { Link } from './Link';
import './resumeBanner-390.css';

/** Экраны, где ход разбора уже показан на месте. */
const OWN_STATUS = 'p04';
/** Экран результата: открыт — итог увиден. */
const RESULT = 'p06';

function Dismiss() {
  return (
    <button type="button" className="icon-btn" aria-label="Скрыть" onClick={resetResumeImport}>
      <Icon name="close" />
    </button>
  );
}

/** B811: ход и итог разбора резюме там, где кандидат сейчас, со ссылкой на результат. */
export function ResumeImportBanner({ node }: { readonly node: string | null }) {
  const state = useResumeImport();
  const seen = node === RESULT && state.step === 'done';
  // Выход из кабинета: итог чужой сессии не переносится.
  useEffect(() => resetResumeImport, []);
  useEffect(() => {
    if (seen) resetResumeImport();
  }, [seen]);
  if (state.step === 'idle' || node === OWN_STATUS || seen) return null;
  return (
    <div className="rimp">
      {state.step === 'reading' ? <StatusLine state="wait" text="Читаем резюме…" /> : null}
      {state.step === 'done' ? (
        <StatusLine
          state="ok"
          text="Резюме прочитано"
          action={
            <>
              <Link className="row-act" to={buildNodePath(RESULT)}>
                Проверить записи
              </Link>
              <Dismiss />
            </>
          }
        />
      ) : null}
      {state.step === 'error' ? (
        <StatusLine
          state="err"
          text={state.message}
          action={
            <>
              <Link className="row-act" to={buildNodePath(OWN_STATUS)}>
                Загрузить снова
              </Link>
              <Dismiss />
            </>
          }
        />
      ) : null}
    </div>
  );
}
