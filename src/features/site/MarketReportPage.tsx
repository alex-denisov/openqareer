import React from 'react';
import {
  MIN_REPORT_SAMPLE,
  marketReportPath,
  marketReportTitle,
  monthRange,
  type MarketDashboardExtras,
  type MarketReport,
} from '../../../shared/marketReport';
import { salaryRolePath } from '../../../shared/salaryMarketPublic';

/** GEO + Data Dashboard (27.11): live 2026 aggregates + monthly slices from prepared SQLite tables. */

const PERIOD: Readonly<Record<string, string>> = {
  hour: 'в час',
  month: 'в месяц',
  year: 'в год',
};

const SHORT_MONTHS = [
  'Янв',
  'Фев',
  'Мар',
  'Апр',
  'Май',
  'Июн',
  'Июл',
  'Авг',
  'Сен',
  'Окт',
  'Ноя',
  'Дек',
];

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
  const text = value < 10 && value > 0 ? value.toFixed(1).replace('.', ',') : String(Math.round(value));
  return `${text} %`;
}

function shortMonthLabel(yyyyMm: string): string {
  const mon = Number(yyyyMm.split('-')[1] ?? 1);
  return SHORT_MONTHS[mon - 1] ?? yyyyMm;
}

function MonthlyBarsSvg({
  items,
  label,
}: {
  readonly items: readonly { readonly label: string; readonly value: number }[];
  readonly label: string;
}) {
  if (items.length === 0) return null;
  const max = Math.max(...items.map((x) => x.value), 1);
  const width = 560;
  const height = 148;
  const padBottom = 26;
  const padTop = 20;
  const plotH = height - padBottom - padTop;
  const step = width / items.length;
  const barW = Math.min(44, step * 0.62);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mr-svg" role="img" aria-label={label}>
      <title>{label}</title>
      <line x1="0" y1={height - padBottom} x2={width} y2={height - padBottom} className="mr-bar-axis" />
      {items.map((item, idx) => {
        const h = Math.max(4, Math.round((item.value / max) * plotH));
        const x = Math.round(idx * step + (step - barW) / 2);
        const y = height - padBottom - h;
        return (
          <g key={`${item.label}-${idx}`}>
            <rect x={x} y={y} width={barW} height={h} rx="4" className="mr-bar-rect" />
            <text x={x + barW / 2} y={y - 6} textAnchor="middle" className="mr-bar-val">
              {num(item.value)}
            </text>
            <text x={x + barW / 2} y={height - 8} textAnchor="middle" className="mr-bar-label">
              {item.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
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
        <circle cx="58" cy="58" r={radius} className="mr-gauge-track" strokeDasharray={`${arc} ${circ}`} />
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
  sourcesCount,
}: {
  readonly remoteCount: number;
  readonly totalCount: number;
  readonly sourcesCount?: number;
}) {
  const pctLabel = percent(remoteCount, totalCount);
  return (
    <section className="mr-panel mr-span-4" aria-labelledby="h-remote-gauge">
      <div className="mr-panel-head">
        <h2 id="h-remote-gauge">Удалённый формат</h2>
      </div>
      <div className="mr-gauge-wrap">
        <RemoteGaugeSvg remoteCount={remoteCount} totalCount={totalCount} pctLabel={pctLabel} />
        <div className="mr-gauge-stats">
          <div>
            Удалённых: <b>{num(remoteCount)}</b>
          </div>
          <div>
            Всего в срезе: <b>{num(totalCount)}</b>
          </div>
          {sourcesCount ? (
            <div>
              Активных источников: <b>{num(sourcesCount)}</b>
            </div>
          ) : null}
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
          Ни в одной валюте и периоде оплаты не набралось {MIN_REPORT_SAMPLE} вилок с явным периодом.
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
    </section>
  );
}

function SourcesPanel({ extras }: { readonly extras: MarketDashboardExtras | null }) {
  if (!extras || extras.sourceGroups.length === 0) return null;
  const max = Math.max(...extras.sourceGroups.map((g) => g.count), 1);
  return (
    <section className="mr-panel mr-span-5" id="sources" aria-labelledby="h-sources">
      <div className="mr-panel-head">
        <h2 id="h-sources">Источники вакансий 2026</h2>
        <span className="mr-meta">{num(extras.sourcesCount)} источников</span>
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
              <div className="mr-fill" style={{ width: `${Math.max(4, Math.round((group.count / max) * 100))}%` }} />
            </div>
          </li>
        ))}
      </ul>
      {extras.topSources.length > 0 ? (
        <p className="mr-meta">
          Крупнейшие: {extras.topSources.slice(0, 4).map((s) => `${s.name} (${num(s.count)})`).join(', ')}.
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
              {role.linkable ? <a href={salaryRolePath(role.slug)}>{role.label}</a> : <span>{role.label}</span>}
              <span className="mr-bars-num">
                {num(role.count)} ({percent(role.count, totalVacancies)})
              </span>
            </div>
            <div className="mr-track">
              <div className="mr-fill" style={{ width: `${Math.max(4, Math.round((role.count / max) * 100))}%` }} />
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
      <RolesPanel roles={roles} totalVacancies={totalVacancies} spanClass={hasSkills ? 'mr-span-7' : 'mr-span-12'} />
      {hasSkills && skills ? <SkillsPanel skills={skills} /> : null}
    </>
  );
}

function MethodSection({ report }: { readonly report: MarketReport }) {
  const range = monthRange(report.month);
  return (
    <details className="mr-method mr-span-12" id="method">
      <summary>
        <span>Как считали: выборка, дедупликация и правила публикации</span>
        <span className="mr-meta">
          {date(range.start)} — {date(range.end)} · расчёт {date(report.generatedAt)}
        </span>
      </summary>
      <ul>
        <li>
          Вакансия — карточка каталога после сведения дублей: за {num(report.vacancies)} вакансиями
          среза стоит {num(report.sourceRecords)} записей исходных площадок.
        </li>
        <li>Месяц вакансии определяется по дате первой публикации в источнике.</li>
        <li>
          В медиану входят только закрытые вилки «от — до» с явно указанным периодом оплаты (час,
          месяц, год). Валюты и периоды не пересчитываются друг в друга.
        </li>
        <li>
          Группы меньше {MIN_REPORT_SAMPLE} наблюдений не публикуются
          {report.hiddenSalaryGroups > 0
            ? `; скрыто малых групп: ${report.hiddenSalaryGroups}`
            : ''}
          .
        </li>
      </ul>
    </details>
  );
}

export function MarketReportPage({ report }: { readonly report: MarketReport }) {
  const range = monthRange(report.month);
  const barItems = report.topRoles.slice(0, 6).map((role) => ({
    label: role.label.split(' ')[0] ?? role.label,
    value: role.count,
  }));
  return (
    <main id="main" tabIndex={-1} className="ps-wrap ps-page mr-dash">
      <nav className="ps-crumbs" aria-label="Навигационная цепочка">
        <a href="/">Главная</a>
        <span>/</span>
        <a href="/reports">Отчёты о рынке</a>
        <span>/</span>
        <span>{report.month}</span>
      </nav>
      <header className="mr-head">
        <div>
          <h1>{marketReportTitle(report.month)}</h1>
          <p className="mr-lead">
            Выборка {num(report.vacancies)} уникальных вакансий ({num(report.sourceRecords)} записей
            источников) с {date(range.start)} по {date(range.end)}.
          </p>
        </div>
        <span className="mr-meta">Расчёт {date(report.generatedAt)}</span>
      </header>
      <div className="mr-grid">
        <section className="mr-panel is-dark mr-span-8" aria-labelledby="h-month-hero">
          <div className="mr-panel-head">
            <h2 id="h-month-hero">Топ ролей в срезе месяца</h2>
            <span className="mr-kpi-sub">{num(report.withPeriodisedRange)} с периодом оплаты</span>
          </div>
          <div className="mr-kpi-row">
            <span className="mr-kpi-big">{num(report.vacancies)}</span>
            <span className="mr-kpi-sub">уникальных вакансий за {report.month}</span>
          </div>
          <MonthlyBarsSvg items={barItems} label={`Распределение вакансий по ролям за ${report.month}`} />
        </section>
        {report.remote !== undefined ? (
          <RemoteGaugePanel remoteCount={report.remote} totalCount={report.vacancies} />
        ) : null}
        <SalariesPanel report={report} spanClass="mr-span-12" />
        <RolesAndSkillsBand
          roles={report.topRoles}
          totalVacancies={report.vacancies}
        />
        <MethodSection report={report} />
      </div>
    </main>
  );
}

function HubHeroPanel({
  ordered,
  latest,
  total2026,
  totalSources2026,
}: {
  readonly ordered: readonly MarketReport[];
  readonly latest: MarketReport;
  readonly total2026: number;
  readonly totalSources2026: number;
}) {
  const chartItems =
    ordered.length >= 2
      ? ordered.map((r) => ({ label: shortMonthLabel(r.month), value: r.vacancies }))
      : latest.topRoles.slice(0, 6).map((r) => ({
          label: r.label.split(' ')[0] ?? r.label,
          value: r.count,
        }));
  return (
    <section className="mr-panel is-dark mr-span-8" aria-labelledby="h-hub-hero">
      <div className="mr-panel-head">
        <h2 id="h-hub-hero">
          {ordered.length >= 2 ? 'Динамика публикаций 2026' : `Срез за ${latest.month}`}
        </h2>
        <span className="mr-kpi-sub">{num(totalSources2026)} записей источников</span>
      </div>
      <div className="mr-kpi-row">
        <span className="mr-kpi-big">{num(total2026)}</span>
        <span className="mr-kpi-sub">
          уникальных вакансий за {ordered.length} {ordered.length === 1 ? 'месяц' : 'мес. 2026'}
        </span>
      </div>
      <MonthlyBarsSvg items={chartItems} label="Динамика вакансий в 2026 году" />
    </section>
  );
}

function MonthCardsSection({ reports }: { readonly reports: readonly MarketReport[] }) {
  return (
    <section className="mr-panel mr-span-12" aria-labelledby="h-months">
      <div className="mr-panel-head">
        <h2 id="h-months">Отчёты по месяцам 2026 года</h2>
      </div>
      <ul className="mr-months">
        {reports.map((report) => (
          <li key={report.month} className="mr-month-card">
            <a href={marketReportPath(report.month)}>
              <b>{marketReportTitle(report.month)}</b>
              <span>
                Вакансий: {num(report.vacancies)} · Удалённых:{' '}
                {report.remote !== undefined ? percent(report.remote, report.vacancies) : 'нет данных'}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MarketCtaBand() {
  return (
    <section className="mr-panel mr-span-12 mr-cta-inline" aria-label="Дальнейшие действия">
      <div>
        <h2>Сверьте свою зарплату и резюме с рынком</h2>
        <p className="mr-meta">
          Зарплатные вилки по вашей должности, налоги в 13 странах и проверка резюме на ATS.
        </p>
      </div>
      <div className="sm-groups">
        <a href="/salaries" className="ps-btn is-primary">
          Зарплаты по профессиям
        </a>
        <a href="/tools/salary-calculator" className="ps-btn">
          Калькулятор на руки
        </a>
        <a href="/tools/resume" className="ps-btn">
          Проверить резюме на ATS
        </a>
      </div>
    </section>
  );
}

function summarizeHub(
  reports: readonly MarketReport[],
  extras: MarketDashboardExtras | null,
) {
  const ordered = [...reports].sort((a, b) => a.month.localeCompare(b.month));
  const latest = reports[0]!;
  const rolesForBars =
    extras && extras.topSalaryRoles.length > 0
      ? extras.topSalaryRoles.map((r) => ({ slug: r.role, label: r.label, count: r.sampleSize, linkable: true }))
      : latest.topRoles;
  return {
    ordered,
    latest,
    total2026: reports.reduce((sum, r) => sum + r.vacancies, 0),
    totalSources2026: reports.reduce((sum, r) => sum + r.sourceRecords, 0),
    totalRemote: reports.reduce((sum, r) => sum + (r.remote ?? 0), 0),
    rolesForBars,
    rolesDenom:
      extras && extras.topSalaryRoles.length > 0
        ? Math.max(latest.vacancies, extras.activePoolVacancies || 1)
        : latest.vacancies,
  };
}

export function MarketReportsHub({
  reports,
  extras = null,
}: {
  readonly reports: readonly MarketReport[];
  readonly extras?: MarketDashboardExtras | null;
}) {
  const hub = summarizeHub(reports, extras);
  const { ordered, latest } = hub;
  return (
    <main id="main" tabIndex={-1} className="ps-wrap ps-page mr-dash">
      <nav className="ps-crumbs" aria-label="Навигационная цепочка">
        <a href="/">Главная</a>
        <span>/</span>
        <span>Отчёты о рынке</span>
      </nav>
      <header className="mr-head">
        <div>
          <h1>Рынок вакансий в 2026 году</h1>
          <p className="mr-lead">
            Аналитика по открытому каталогу: дедуплицированные вакансии, десятки прямых ATS-досок и
            медианы вилок с подтверждённым периодом оплаты.
          </p>
        </div>
        <span className="mr-meta">Обновлено {date(extras?.updatedAt ?? latest.generatedAt)}</span>
      </header>
      <div className="mr-grid">
        <HubHeroPanel
          ordered={ordered}
          latest={latest}
          total2026={hub.total2026}
          totalSources2026={hub.totalSources2026}
        />
        <RemoteGaugePanel remoteCount={hub.totalRemote} totalCount={hub.total2026} sourcesCount={extras?.sourcesCount} />
        <SalariesPanel report={latest} spanClass={extras?.sourceGroups.length ? 'mr-span-7' : 'mr-span-12'} />
        <SourcesPanel extras={extras} />
        <RolesAndSkillsBand roles={hub.rolesForBars} totalVacancies={hub.rolesDenom} skills={extras?.topSkills} />
        <MonthCardsSection reports={reports} />
        <MarketCtaBand />
        <MethodSection report={latest} />
      </div>
    </main>
  );
}
