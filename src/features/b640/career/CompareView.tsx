import { pluralRu } from '../../../../shared/pluralRu';
import { Button, Icon, InfoTip, Link, StatusLine } from '../kit';
import type { B640Node } from '../routes';
import { useShell } from '../shell/ShellContext';
import type { RolesData } from './careerApi';
import { pageAttrs } from './careerPaths';
import { OwnRole } from './OwnRole';
import { PICK_ERROR } from './RolePickDialog';
import { skillCheckPath } from './skillCheckModel';
import { roleKey, searchButtonLabel, useRolePick, type RolePick } from './useRolePick';
import { compareCheckTag, type RoleRow } from './rolesModel';

const COLUMNS = 3;
const TIP =
  'Вилка и число вакансий — по вакансиям за 30 дней; вилка — по вакансиям с указанной зарплатой.';

const vacancyCount = (row: RoleRow): string =>
  row.vacancies === null
    ? 'вакансий не найдено'
    : pluralRu(row.vacancies, ['вакансия', 'вакансии', 'вакансий']);

function market(row: RoleRow): string {
  const count = vacancyCount(row);
  return row.wage ? `${row.wage} · ${count}` : count;
}

function CheckTag({ row }: { readonly row: RoleRow }) {
  const tag = compareCheckTag(row);
  return <span className={tag.ok ? 'tag ok' : 'tag miss'}>{tag.text}</span>;
}

interface PickProps {
  readonly rows: readonly RoleRow[];
  readonly picked: ReadonlySet<string>;
  readonly onToggle: (title: string) => void;
}

const BADGES = ['Ближе всего к вашему опыту', 'Выше зарплата', 'Больше вакансий'] as const;

/** v2 (К3): три роли карточками — деньги, что подтверждает опыт, чего не хватает, «Искать в этой роли». */
function DeskTable({ rows, picked, onToggle }: PickProps) {
  return (
    <div className="cr-roles only-desk-t">
      {rows.map((row, index) => (
        <article
          className={index === 0 ? 'cr-role is-best' : 'cr-role'}
          aria-labelledby={`role-${row.id}`}
          key={row.id}
        >
          <span className={index === 0 ? 'cr-badge' : 'cr-badge is-plain'}>
            {BADGES[index] ?? 'Роль по опыту'}
          </span>
          <h3 id={`role-${row.id}`}>{row.label}</h3>
          <b className="cr-money num">{row.wage ?? 'нет данных о зарплатах'}</b>
          <dl className="cr-dl">
            <div>
              <dt>Подтверждает опыт</dt>
              <dd>{row.confirms ?? '—'}</dd>
            </div>
            <div>
              <dt>Чего не хватает</dt>
              <dd>{row.lacks ?? '—'}</dd>
            </div>
            <div>
              <dt>Проверка навыков</dt>
              <dd data-col={row.title}>
                <CheckTag row={row} />
              </dd>
            </div>
          </dl>
          <label className="cr-pick r2-pick">
            <input
              type="checkbox"
              checked={picked.has(roleKey(row.title))}
              onChange={() => onToggle(row.title)}
            />
            Искать в этой роли
          </label>
        </article>
      ))}
    </div>
  );
}

function MobileList({ rows, picked, onToggle }: PickProps) {
  return (
    <ul className="rr-list only-mob" aria-label="Роли">
      {rows.map((row) => (
        <li className="rr-item" key={row.id}>
          <label className="rr-pick">
            <input
              type="checkbox"
              checked={picked.has(roleKey(row.title))}
              onChange={() => onToggle(row.title)}
            />
            <span className="vh">Выбрать роль: {row.label}</span>
          </label>
          <details className="rr-row">
            <summary>
              <span className="rr-name">{row.label}</span>
              <CheckTag row={row} />
              <span className="rr-meta num">{market(row)}</span>
              <Icon name="down" />
            </summary>
            <dl className="kv">
              <dt>Подтверждает опыт</dt>
              <dd>{row.confirms ?? '—'}</dd>
              <dt>Чего не хватает</dt>
              <dd>{row.lacks ?? '—'}</dd>
              <dt>Проверка навыков</dt>
              <dd>
                <CheckTag row={row} />
              </dd>
            </dl>
          </details>
        </li>
      ))}
    </ul>
  );
}

function initialPick(rows: readonly RoleRow[]): readonly string[] {
  const search = rows.filter((row) => row.origin === 'search').map((row) => row.title);
  const first = rows[0];
  return search.length > 0 ? search : first ? [first.title] : [];
}

function SearchActions({
  pick,
  columns,
}: {
  readonly pick: RolePick;
  readonly columns: readonly RoleRow[];
}) {
  const busy = pick.state === 'busy';
  const first = columns.find((row) => row.title === pick.selected[0]);
  const checkLabel = first?.check ? 'Проверить вторую роль' : 'Проверить навыки';
  // B764: вторую роль выбирает C04 — первую роль поиска, проверку которой можно начать;
  // названная здесь роль могла оказаться без требований (тупик «мало требований»).
  const checkRole = first?.check ? undefined : pick.selected[0];
  return (
    <>
      {pick.state === 'error' ? <StatusLine state="err" text={PICK_ERROR} /> : null}
      <div className="actions r2-actions cr-pick-bar">
        <button
          className="btn is-primary r2-main"
          type="button"
          disabled={pick.selected.length === 0 || busy}
          aria-busy={busy || undefined}
          onClick={() => void pick.search()}
        >
          {searchButtonLabel(pick.selected)}
        </button>
        <Link className="btn" to={skillCheckPath(checkRole)}>
          {checkLabel}
        </Link>
      </div>
    </>
  );
}

function ForkBlock() {
  const { openConsultant } = useShell();
  return (
    <section className="card cr-card" aria-labelledby="fork-title">
      <div className="cr-sec-h">
        <h2 id="fork-title">Не можете выбрать</h2>
      </div>
      <p className="cr-sum">Поможет выбрать роль за пару вопросов.</p>
      <div className="cr-form-act">
        <Button onClick={() => openConsultant()}>Поговорить</Button>
      </div>
    </section>
  );
}

/** S10 «Ищу, кем работать»: три ближайшие роли рядом, отметить и искать. */
export function CompareView({
  node,
  state,
  data,
  reload,
}: {
  readonly node: B640Node;
  readonly state?: string;
  readonly data: RolesData;
  readonly reload: () => void;
}) {
  const columns = data.rows.slice(0, COLUMNS);
  const pick = useRolePick(columns, initialPick(columns), data.campaign);
  const [top] = columns;
  return (
    <div className="page cr-page" {...pageAttrs(node, state)}>
      <section aria-labelledby="cmp-title">
        <div className="lead-head">
          <h2 className="lead-title is-long cr-h-xl" id="cmp-title">
            {top ? `Ближе всего — ${top.label}` : 'Ролей пока нет'}
          </h2>
          <InfoTip label="Как посчитано" text={TIP} />
        </div>
        <p className="cr-sum">
          Роли, где ваш опыт подходит лучше всего. Отметьте подходящие и смотрите вакансии по ним.
        </p>
      </section>
      {columns.length > 0 ? (
        <>
          <DeskTable rows={columns} picked={pick.picked} onToggle={pick.toggle} />
          <MobileList rows={columns} picked={pick.picked} onToggle={pick.toggle} />
        </>
      ) : null}
      <SearchActions pick={pick} columns={columns} />
      <div className="cr-two cr-top">
        <ForkBlock />
        <section className="card cr-card" aria-labelledby="own-title">
          <div className="cr-sec-h">
            <h2 id="own-title">Нет вашей роли?</h2>
          </div>
          <p className="cr-sum">Назовите её, посчитаем так же.</p>
          <div className="cr-form-act">
            <OwnRole onAdded={reload} />
          </div>
        </section>
      </div>
    </div>
  );
}
