import { useEffect, useState, type ReactNode } from 'react';
import type { CampaignMetaView } from '../../coach/matchedVacancyApi';
import { SECTION_CACHE_KEYS } from '../../shell/sectionCache';
import { useShell } from '../shell/ShellContext';
import { Link } from '../kit';
import { buildNodePath, type B640Node } from '../routes';
import { BlockError, BlockSkeleton } from '../today/parts';
import { useLoad } from '../today/useLoad';
import { loadCampaign, loadRoles, loadSelectionTotal, type RolesData } from './careerApi';
import { pageAttrs } from './careerPaths';
import { ConditionsCard, SkillsCard, SkillsCardPlace } from './CareerCards';
import { roleLabel } from './roleLabel';
import { RolePickLoad } from './RolePickDialog';
import { RoleTable } from './RoleTable';
import { searchStrip, type RoleRow } from './rolesModel';
import { roleKey } from './useRolePick';
import { useCareerMark } from './loadMarks';

/** Ожидание и ошибка первого чтения ролей — на месте страницы. */
export function RolesLoad({
  node,
  state,
  children,
}: {
  readonly node: B640Node;
  readonly state?: string;
  readonly children: (data: RolesData, reload: () => void) => ReactNode;
}) {
  const load = useLoad(loadRoles, SECTION_CACHE_KEYS.careerRoles);
  if (load.state === 'ready') return <>{children(load.data, load.retry)}</>;
  return (
    <div className="page" {...pageAttrs(node, state)}>
      {load.state === 'loading' ? (
        <BlockSkeleton label="Подбираем роли" rows={3} />
      ) : (
        <BlockError text="Не удалось загрузить роли." onRetry={load.retry} />
      )}
    </div>
  );
}

/**
 * B768: число вакансий выбора догружается в полосу роли, таблица его не ждёт.
 * `undefined` — ещё считается (на месте числа скелетон), `null` — не прочиталось.
 */
function useSelectionTotal(
  titles: readonly string[],
  counting: boolean,
): number | null | undefined {
  const [total, setTotal] = useState<number | null | undefined>(undefined);
  const key = counting ? titles.join('\n') : null;
  useEffect(() => {
    setTotal(undefined);
    if (key === null) return undefined;
    const controller = new AbortController();
    void loadSelectionTotal(key ? key.split('\n') : [], controller.signal).then((value) => {
      if (!controller.signal.aborted) setTotal(value);
    });
    return () => controller.abort();
  }, [key]);
  return total;
}

/** B792: место числа вакансий, пока подборка считается (на проде до 15 с). */
function CountPlace() {
  useCareerMark('skeleton');
  return (
    <span
      className="ls-bar role-strip-sk role-strip-sk-n"
      role="status"
      aria-busy="true"
      aria-label="Считаем вакансии"
    />
  );
}

/** B792: каркас карточки «Ваши роли» до ответа кампании — подпись на месте, роль скелетоном. */
export function RoleStripPlace() {
  useCareerMark('skeleton');
  return (
    <section className="card cr-card cr-next" role="status" aria-busy="true" aria-label="Ваши роли">
      <p className="cr-kicker">Ваши роли</p>
      <span className="ls-bar role-strip-sk" />
    </section>
  );
}

function SearchRoleList({
  titles,
  titlesRu,
  rows,
}: {
  readonly titles: readonly string[];
  readonly titlesRu: CampaignMetaView['titlesRu'];
  readonly rows: readonly RoleRow[] | null;
}) {
  if (titles.length === 0) return <p className="cr-sum">Роль поиска не выбрана</p>;
  return (
    <ul className="cr-role-l">
      {titles.map((title) => (
        <li key={title}>
          <b>{roleLabel(title, titlesRu)}</b>
          <span className="cr-money num">
            {rows?.find((row) => roleKey(row.title) === roleKey(title))?.wage ?? ''}
          </span>
        </li>
      ))}
    </ul>
  );
}

function SearchRoleStrip({
  campaign,
  rows,
  counting,
  onEdit,
}: {
  readonly campaign: CampaignMetaView;
  readonly rows: readonly RoleRow[] | null;
  /** Число вакансий спрашиваем после таблицы: расчёт подборки её задержал бы. */
  readonly counting: boolean;
  readonly onEdit: () => void;
}) {
  const titles = campaign.roles.value;
  const total = useSelectionTotal(titles, counting);
  const strip = searchStrip(titles, total ?? null, campaign.titlesRu);
  useCareerMark('role');
  useCareerMark('count', Boolean(strip?.count));
  return (
    <section className="card cr-card cr-next" aria-labelledby="role-title">
      <p className="cr-kicker">Ваши роли</p>
      <h2 className="vh" id="role-title">
        {strip?.title ?? 'Роль не выбрана'}
      </h2>
      <SearchRoleList titles={titles} titlesRu={campaign.titlesRu} rows={rows} />
      {strip && total === undefined ? <CountPlace /> : null}
      {strip?.count ? <p className="cr-count num">{strip.count}</p> : null}
      <div className="cr-form-act">
        {titles.length > 0 ? (
          <>
            <Link className="btn is-primary is-lg" to={buildNodePath('s07')}>
              Смотреть вакансии
            </Link>
            <button className="btn is-quiet" type="button" onClick={onEdit}>
              Сменить роли
            </button>
          </>
        ) : (
          <button className="btn is-primary is-lg" type="button" onClick={onEdit}>
            Выбрать роли
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * S9 «Карьера» (v2, К3): одна страница — «Ваши роли», «Роли по вашему опыту»,
 * «Условия поиска» с «Релокацией» и «Проверка навыков». B792: роли поиска и таблица
 * читаются независимо; пока часть читается, на её месте каркас.
 */
export function RolesView({ node }: { readonly node: B640Node }) {
  const { search } = useShell();
  // «Выбрать роль» из проверки навыков открывает выбор роли поиска сразу (B645).
  const [picking, setPicking] = useState(() => new URLSearchParams(search).get('pick') === '1');
  const campaign = useLoad(loadCampaign, SECTION_CACHE_KEYS.careerCampaign);
  const roles = useLoad(loadRoles, SECTION_CACHE_KEYS.careerRoles);
  const data = roles.state === 'ready' ? roles.data : null;
  const meta = data?.campaign ?? (campaign.state === 'ready' ? campaign.data : null);
  useCareerMark('roles', data !== null);
  return (
    <div className="page cr-page" {...pageAttrs(node)}>
      {meta ? (
        <SearchRoleStrip
          campaign={meta}
          rows={data?.rows ?? null}
          counting={data !== null}
          onEdit={() => setPicking(true)}
        />
      ) : campaign.state === 'loading' ? (
        <RoleStripPlace />
      ) : null}
      {data ? <RoleTable rows={data.rows} onOwnRoleAdded={roles.retry} /> : null}
      {roles.state === 'loading' ? <BlockSkeleton label="Подбираем роли" rows={3} /> : null}
      {roles.state === 'error' ? (
        <BlockError text="Не удалось загрузить роли." onRetry={roles.retry} />
      ) : null}
      <div className="cr-two">
        <ConditionsCard />
        {data ? <SkillsCard role={meta?.roles.value[0]} /> : <SkillsCardPlace />}
      </div>
      {picking && data ? <RolePickLoad rows={data.rows} onClose={() => setPicking(false)} /> : null}
    </div>
  );
}
