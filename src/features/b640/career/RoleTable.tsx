import { useState } from 'react';
import { pluralRu } from '../../../../shared/pluralRu';
import { Icon, InfoTip, Link } from '../kit';
import { OwnRole } from './OwnRole';
import { roleVacanciesPath } from './careerPaths';
import { ORIGIN_LABEL, type RoleRow } from './rolesModel';

const SHOWN = 5;
const SOURCE =
  'Вилка — по вакансиям с указанной зарплатой за 30 дней; число вакансий с зарплатой — у каждой роли. Где таких вакансий нет, вилку не показываем.';

function Origin({ row }: { readonly row: RoleRow }) {
  return row.origin === 'search' ? (
    <span className="tag ok">{ORIGIN_LABEL.search}</span>
  ) : (
    <>{ORIGIN_LABEL[row.origin]}</>
  );
}

function Wage({ row }: { readonly row: RoleRow }) {
  return (
    <>
      {row.wage}
      <span className="c9-n">{row.wageNote}</span>
    </>
  );
}

function GoLink({ row }: { readonly row: RoleRow }) {
  return (
    <Link
      className="btn is-quiet c9-go"
      to={roleVacanciesPath(row.title)}
      aria-label={`Вакансии по роли «${row.label}»`}
    >
      Вакансии
    </Link>
  );
}

const count = (row: RoleRow): string => (row.vacancies === null ? '—' : String(row.vacancies));

/** v2 (К3): «Роль · Деньги · Вакансии» — вилка с числом вакансий в одной ячейке. */
function DeskTable({ rows }: { readonly rows: readonly RoleRow[] }) {
  return (
    <div className="cr-rt only-desk-t">
      <div className="cr-rt-h" role="presentation">
        <span>Роль</span>
        <span>Деньги</span>
        <span />
      </div>
      <ul className="cr-rt-l">
        {rows.map((row) => (
          <li className="cr-rt-r" key={row.id}>
            <b className="cr-rt-n">{row.label}</b>
            <span className="cr-rt-pay num">{row.wage ?? 'нет данных о зарплатах'}</span>
            <span className="cr-rt-act">
              <GoLink row={row} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MobileList({ rows }: { readonly rows: readonly RoleRow[] }) {
  return (
    <ul className="c9-accs only-mob" aria-label="Роли по вашему профилю">
      {rows.map((row) => (
        <li className="c9-acc" key={row.id}>
          <details>
            <summary>
              <span className="c9-name">{row.label}</span>
              <span className="num c9-cnt">{count(row)}</span>
              <Icon name="down" className="c9-chev" />
            </summary>
            <dl className="kv">
              <dt>Вилка</dt>
              <dd className="num">
                <Wage row={row} />
              </dd>
              <dt>Откуда</dt>
              <dd>
                <Origin row={row} />
              </dd>
            </dl>
            <GoLink row={row} />
          </details>
        </li>
      ))}
    </ul>
  );
}

/** v2 (К3): «Роли по вашему опыту · N» — пять строк, «Ещё N роли» и «Назвать свою роль». */
export function RoleTable({
  rows,
  onOwnRoleAdded,
}: {
  readonly rows: readonly RoleRow[];
  readonly onOwnRoleAdded: () => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, SHOWN);
  const rest = rows.length - shown.length;
  return (
    <section className="card cr-card c9-near" aria-labelledby="near-title">
      <div className="cr-sec-h">
        <h2 id="near-title">
          Роли по вашему опыту · {rows.length}
          <InfoTip label="Как посчитано" text={SOURCE} />
        </h2>
      </div>
      {rows.length === 0 ? (
        <p className="mod-text">Ролей пока нет — добавьте опыт в профиль</p>
      ) : (
        <>
          <DeskTable rows={shown} />
          <MobileList rows={shown} />
        </>
      )}
      <div className="cr-form-act">
        {rest > 0 ? (
          <button className="btn is-quiet" type="button" onClick={() => setAll(true)}>
            Ещё {pluralRu(rest, ['роль', 'роли', 'ролей'])}
          </button>
        ) : null}
        <OwnRole onAdded={onOwnRoleAdded} />
      </div>
    </section>
  );
}
