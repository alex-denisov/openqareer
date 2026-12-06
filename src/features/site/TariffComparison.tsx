import React from 'react';
import { Check } from '@phosphor-icons/react';
import { COMPARE_ROWS, PLAN_CARDS, type CompareRow } from './tariffsPageContent';

const PRO_COLUMN = PLAN_CARDS.findIndex((card) => card.recommended) + 1;

function cellClass(column: number, tab: number): string | undefined {
  const names = [column === PRO_COLUMN ? 'is-hl' : '', column === tab ? 'is-on' : ''].filter(
    Boolean,
  );
  return names.length > 0 ? names.join(' ') : undefined;
}

function Row({ row, tab }: Readonly<{ row: CompareRow; tab: number }>) {
  if ('group' in row) {
    return (
      <tr className="is-grp">
        <td colSpan={PLAN_CARDS.length + 1}>{row.group}</td>
      </tr>
    );
  }
  return (
    <tr>
      <td>
        {row.href ? (
          <a className="pg-link" href={row.href}>
            {row.label}
          </a>
        ) : (
          row.label
        )}
      </td>
      {row.cells.map((cell, index) => (
        <td key={index} className={cellClass(index + 1, tab)}>
          {cell === 'y' ? (
            <Check size={16} className="pg-icon pg-yes" aria-label="Входит" />
          ) : cell === 'n' ? (
            <span className="pg-no" aria-label="Не входит">
              —
            </span>
          ) : (
            <span className="pg-val">{cell}</span>
          )}
        </td>
      ))}
    </tr>
  );
}

function CompareTable({ rows, tab }: Readonly<{ rows: readonly CompareRow[]; tab: number }>) {
  return (
    <div className="pg-card pg-cmp-wrap">
      <table className="pg-cmp" id="cmp">
        <thead>
          <tr>
            <th>Что умеет openqareer</th>
            {PLAN_CARDS.map((card, index) => (
              <th key={card.id} className={cellClass(index + 1, tab)}>
                {card.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Row key={'group' in row ? row.group : row.label} row={row} tab={tab} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TariffComparison() {
  const [tab, setTab] = React.useState(PRO_COLUMN);
  return (
    <section className="pg-sec">
      <div className="ps-wrap">
        <div className="pg-sh is-one">
          <div>
            <span className="pg-label">Сравнение</span>
            <h2>Что входит в каждый тариф</h2>
          </div>
          <p>
            Роли, резюме и отклики есть на каждом тарифе. Standard добавляет тренировки и «Хочу в
            компанию», Pro все роли и подготовку к собеседованиям, Max автоотклики, LinkedIn, разбор
            записи интервью и торг по офферу.
          </p>
        </div>
        <div className="pg-tabs" role="group" aria-label="Тариф для сравнения">
          {PLAN_CARDS.map((card, index) => (
            <button
              key={card.id}
              type="button"
              aria-pressed={index + 1 === tab}
              onClick={() => setTab(index + 1)}
            >
              {card.name}
            </button>
          ))}
        </div>
        <CompareTable rows={COMPARE_ROWS} tab={tab} />
        <p className="pg-small pg-doubt">
          Не уверены, что нужно платить?{' '}
          <a className="pg-link" href="/signup?from=tariffs-doubt">
            Начните с Free
          </a>
          : оценка профиля и ролей, подбор вакансий и 2 отклика в месяц без срока.
        </p>
      </div>
    </section>
  );
}
