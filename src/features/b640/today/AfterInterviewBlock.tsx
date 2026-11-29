import { pluralRu } from '../../../../shared/pluralRu';
import { Icon, Link } from '../kit';
import { InterviewActions } from '../responses/InterviewActions';
import { buildNodePath } from '../routes';
import type { AfterInterview } from './afterInterviewModel';

/** s03b: после интервью главное — разобрать его; ниже — сколько откликов ещё ждут. */
export function AfterInterviewBlock({ data }: { readonly data: AfterInterview }) {
  return (
    <>
      <section className="lead" aria-labelledby="today-debrief">
        <h2 className="lead-title" id="today-debrief">
          Как прошло интервью с {data.company}?
        </h2>
        <p className="lead-sub">
          {data.company} · интервью {data.when}
        </p>
        <div className="actions">
          <InterviewActions
            responseId={data.responseId}
            ahead={false}
            archive={undefined}
            disabled={false}
            onArchive={() => undefined}
          />
        </div>
      </section>
      {data.waiting > 0 ? (
        <section className="mod" aria-labelledby="today-waiting">
          <h3 className="mod-title" id="today-waiting">
            Ещё {pluralRu(data.waiting, ['отклик ждёт', 'отклика ждут', 'откликов ждут'])} вас
          </h3>
          {data.nearest ? <p className="mod-text">Ближайшее: {data.nearest}.</p> : null}
          <div className="actions">
            <Link className="row-act" to={buildNodePath('o01')}>
              Открыть «Отклики»
              <Icon name="right" />
            </Link>
          </div>
        </section>
      ) : null}
    </>
  );
}
