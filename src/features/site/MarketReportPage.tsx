import React from 'react';
import { pluralRu } from '../../../shared/pluralRu';
import {
  MIN_REPORT_SAMPLE,
  marketReportTitle,
  type MarketDashboardExtras,
  type MarketLiveCounts,
  type MarketReport,
} from '../../../shared/marketReport';
import { salaryRolePath } from '../../../shared/salaryMarketPublic';

/** Yearly market report: the stock of the open catalog now, and what the year's postings say. */

const PERIOD: Readonly<Record<string, string>> = {
  hour: 'в час',
  month: 'в месяц',
  year: 'в год',
};

/** Bar width in steps of 5 %: a class, because an inline style is blocked by the page CSP. */
function fillClass(count: number, max: number): string {
  const step = Math.min(20, Math.max(1, Math.round((count / Math.max(1, max)) * 20)));
  return `mr-fill mr-w-${step * 5}`;
}

function num(value: number): string {
  return value.toLocaleString('ru-RU').replace(/\u00a0/gu, ' ');
}

function date(iso: string): string {
  const [year, month, day] = iso.split('-');
  return `${day}.${month}.${year}`;
}

function percent(part: number, whole: number): string {
  if (whole <= 0) return '0 %';
  const value = (part / whole) * 100;
  const text =
    value < 10 && value > 0 ? value.toFixed(1).replace('.', ',') : String(Math.round(value));
  return `${text} %`;
}

function RemoteGaugeSvg({
  remoteCount,
  totalCount,
  pctLabel,
}: {
  readonly remoteCount: number;
  readonly totalCount: number;
  readonly pctLabel: string;
}) {
  const ratio = totalCount > 0 ? Math.min(1, remoteCount / totalCount) : 0;
  const radius = 44;
  const circ = 2 * Math.PI * radius;
  const arc = circ * 0.75;
  return (
    <svg
      viewBox="0 0 116 116"
      className="mr-gauge-svg"
      role="img"
      aria-label={`Доля удалённых вакансий ${pctLabel}: ${num(remoteCount)} из ${num(totalCount)}`}
    >
      <title>{`Доля удалённых вакансий ${pctLabel}`}</title>
      <g transform="rotate(135 58 58)">
        <circle
          cx="58"
          cy="58"
          r={radius}
          className="mr-gauge-track"
          strokeDasharray={`${arc} ${circ}`}
        />
        <circle
          cx="58"
          cy="58"
          r={radius}
          className="mr-gauge-fill"
          strokeDasharray={`${arc * ratio} ${circ}`}
        />
      </g>
      <text x="58" y="64" textAnchor="middle" className="mr-gauge-pct">
        {pctLabel}
      </text>
    </svg>
  );
}

function RemoteGaugePanel({
  remoteCount,
  totalCount,
}: {
  readonly remoteCount: number;
  readonly totalCount: number;
}) {
  const pctLabel = percent(remoteCount, totalCount);
  return (
    <section className="mr-panel mr-span-4" aria-labelledby="h-remote-gauge">
      <div className="mr-panel-head">
        <h2 id="h-remote-gauge">Удалённая работа</h2>
      </div>
      <div className="mr-gauge-wrap">
        <RemoteGaugeSvg remoteCount={remoteCount} totalCount={totalCount} pctLabel={pctLabel} />
        <div className="mr-gauge-stats">
          <div>
            Удалённых: <b>{num(remoteCount)}</b>
          </div>
          <div>
            Всего: <b>{num(totalCount)}</b>
          </div>
        </div>
      </div>
    </section>
  );
}

function SalariesPanel({
  report,
  spanClass,
}: {
  readonly report: MarketReport;
  readonly spanClass: string;
}) {
  return (
    <section className={`mr-panel ${spanClass}`} id="salaries" aria-labelledby="h-salaries">
      <div className="mr-panel-head">
        <h2 id="h-salaries">Медианы зарплатных вилок</h2>
        <span className="mr-meta">выборка {num(report.withPeriodisedRange)}</span>
      </div>
      {report.salaryGroups.length === 0 ? (
        <p>
          Ни в одной валюте и периоде оплаты не набралось {MIN_REPORT_SAMPLE} вилок с явным
          периодом.
        </p>
      ) : (
        <table className="sp-table">
          <thead>
            <tr>
              <th scope="col">Валюта и период</th>
              <th scope="col">Медиана «от»</th>
              <th scope="col">Медиана «до»</th>
              <th scope="col">Вилок</th>
            </tr>
          </thead>
          <tbody>
            {report.salaryGroups.map((group) => (
              <tr key={`${group.currency}-${group.period}`}>
                <td>
                  {group.currency}, {PERIOD[group.period]}
                </td>
                <td data-l="Медиана «от»">{num(group.medianLow)}</td>
                <td data-l="Медиана «до»">{num(group.medianHigh)}</td>
                <td data-l="Вилок">{num(group.sample)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="mr-meta">
        Вилки вакансий, опубликованных с 1 января, с явной валютой и периодом оплаты. Группы меньше{' '}
        {MIN_REPORT_SAMPLE} наблюдений не показываем.
      </p>
    </section>
  );
}

function SourcesPanel({ extras }: { readonly extras: MarketDashboardExtras | null }) {
  if (!extras || extras.sourceGroups.length === 0) return null;
  const max = Math.max(...extras.sourceGroups.map((g) => g.count), 1);
  return (
    <section className="mr-panel mr-span-5" id="sources" aria-labelledby="h-sources">
      <div className="mr-panel-head">
        <h2 id="h-sources">Источники вакансий</h2>
        <span className="mr-meta">
          {pluralRu(extras.sourcesCount, ['источник', 'источника', 'источников'])}
        </span>
      </div>
      <ul className="mr-bars">
        {extras.sourceGroups.slice(0, 5).map((group) => (
          <li key={group.category}>
            <div className="mr-bars-top">
              <span>{group.category}</span>
              <span className="mr-bars-num">
                {num(group.count)} ({group.sources})
              </span>
            </div>
            <div className="mr-track">
              <div className={fillClass(group.count, max)} />
            </div>
          </li>
        ))}
      </ul>
      {extras.topSources.length > 0 ? (
        <p className="mr-meta">
          Крупнейшие:{' '}
          {extras.topSources
            .slice(0, 4)
            .map((s) => `${s.name} (${num(s.count)})`)
            .join(', ')}
          .
        </p>
      ) : null}
    </section>
  );
}

type BarRole = {
  readonly slug: string;
  readonly label: string;
  readonly count: number;
  readonly linkable?: boolean;
};

function RolesPanel({
  roles,
  totalVacancies,
  spanClass,
}: {
  readonly roles: readonly BarRole[];
  readonly totalVacancies: number;
  readonly spanClass: string;
}) {
  const max = Math.max(...roles.map((r) => r.count), 1);
  return (
    <section className={`mr-panel ${spanClass}`} id="roles" aria-labelledby="h-roles">
      <div className="mr-panel-head">
        <h2 id="h-roles">Востребованные роли</h2>
        <a href="/salaries" className="mr-meta">
          Все профессии и зарплаты
        </a>
      </div>
      <ul className="mr-bars">
        {roles.slice(0, 8).map((role) => (
          <li key={role.slug}>
            <div className="mr-bars-top">
              {role.linkable ? (
                <a href={salaryRolePath(role.slug)}>{role.label}</a>
              ) : (
                <span>{role.label}</span>
              )}
              <span className="mr-bars-num">
                {num(role.count)}
                {totalVacancies > 0 ? ` (${percent(role.count, totalVacancies)})` : ''}
              </span>
            </div>
            <div className="mr-track">
              <div className={fillClass(role.count, max)} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SkillsPanel({ skills }: { readonly skills: MarketDashboardExtras['topSkills'] }) {
  return (
    <section className="mr-panel mr-span-5" id="skills" aria-labelledby="h-skills">
      <div className="mr-panel-head">
        <h2 id="h-skills">Навыки в вакансиях за 90 дней</h2>
      </div>
      <ul className="mr-skills">
        {skills.map((skill) => (
          <li key={skill.name}>
            {skill.name}
            <span>{num(skill.mentions)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RolesAndSkillsBand({
  roles,
  totalVacancies,
  skills,
}: {
  readonly roles: readonly BarRole[];
  readonly totalVacancies: number;
  readonly skills?: MarketDashboardExtras['topSkills'];
}) {
  if (roles.length === 0) return null;
  const hasSkills = Boolean(skills && skills.length > 0);
  return (
    <>
      <RolesPanel
        roles={roles}
        totalVacancies={totalVacancies}
        spanClass={hasSkills ? 'mr-span-7' : 'mr-span-12'}
      />
      {hasSkills && skills ? <SkillsPanel skills={skills} /> : null}
    </>
  );
}

function HubHeader({ year, updatedAt }: { readonly year: string; readonly updatedAt: string }) {
  return (
    <>
      <nav className="ps-crumbs" aria-label="Навигационная цепочка">
        <a href="/">Главная</a>
        <span>/</span>
        <span>Отчёты о рынке</span>
      </nav>
      <header className="mr-head">
        <div>
          <h1>{marketReportTitle(year)}</h1>
          <p className="mr-lead">
            Статистика вакансий открытого каталога. Сколько вакансий на рынке труда сейчас, какие
            зарплаты в них указаны и какие роли и навыки встречаются чаще всего.
          </p>
        </div>
        <span className="mr-meta">Обновлено {date(updatedAt)}</span>
      </header>
    </>
  );
}

function HeroPanel({
  report,
  live,
}: {
  readonly report: MarketReport;
  readonly live: MarketLiveCounts | null;
}) {
  const total = live ? live.activeCount : report.vacancies;
  return (
    <section className="mr-panel is-dark mr-span-8" aria-labelledby="h-hero">
      <div className="mr-panel-head">
        <h2 id="h-hero">{live ? 'Вакансии в каталоге сейчас' : 'Вакансии с 1 января'}</h2>
      </div>
      <div className="mr-kpi-row">
        <span className="mr-kpi-big">{num(total)}</span>
        <span className="mr-kpi-sub">
          {live ? `активных на ${date(live.updatedAt)}` : `опубликовано в ${report.year} году`}
        </span>
      </div>
      {live && (live.companies || live.newToday) ? (
        <ul className="mr-hero-stats">
          {live.companies ? (
            <li>
              <b>{num(live.companies)}</b>{' '}
              {pluralRu(live.companies, ['компания', 'компании', 'компаний']).replace(
                /^\d+\s/u,
                '',
              )}
            </li>
          ) : null}
          {live.newToday ? (
            <li>
              <b>{num(live.newToday)}</b> новых за сутки
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}

export function MarketReportsHub({
  report,
  live = null,
  extras = null,
}: {
  readonly report: MarketReport;
  readonly live?: MarketLiveCounts | null;
  readonly extras?: MarketDashboardExtras | null;
}) {
  const hasExtraRoles = Boolean(extras && extras.topSalaryRoles.length > 0);
  const roles: readonly BarRole[] =
    extras && hasExtraRoles
      ? extras.topSalaryRoles.map((r) => ({
          slug: r.role,
          label: r.label,
          count: r.sampleSize,
          linkable: true,
        }))
      : report.topRoles;
  const remoteCount = live ? live.remoteCount : report.remote;
  const remoteTotal = live ? live.activeCount : report.vacancies;
  return (
    <main id="main" tabIndex={-1} className="ps-wrap ps-page mr-dash">
      <HubHeader year={report.year} updatedAt={live?.updatedAt ?? report.generatedAt} />
      <div className="mr-grid">
        <HeroPanel report={report} live={live} />
        {remoteCount !== undefined ? (
          <RemoteGaugePanel remoteCount={remoteCount} totalCount={remoteTotal} />
        ) : null}
        <SalariesPanel
          report={report}
          spanClass={extras?.sourceGroups.length ? 'mr-span-7' : 'mr-span-12'}
        />
        <SourcesPanel extras={extras} />
        <RolesAndSkillsBand
          roles={roles}
          totalVacancies={hasExtraRoles ? 0 : report.vacancies}
          skills={extras?.topSkills}
        />
      </div>
    </main>
  );
}
