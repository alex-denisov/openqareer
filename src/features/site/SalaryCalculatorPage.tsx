import React, { useEffect, useMemo, useState } from 'react';
import { PaperPlaneTilt } from '@phosphor-icons/react';
import {
  CALC_COUNTRIES,
  CALC_PATH,
  CALC_QUICK_AMOUNTS,
  RU_HIGH_RATE_FROM,
  calcCatalogHref,
  calcCountry,
  calcQueryString,
  calculateMonthlyBudget,
  calculateSalary,
  formatCalcMoney,
  parseCalcQuery,
  type CalcCountry,
  type CalcMode,
  type CalcResult,
} from '../../../shared/salaryCalculator';
import { saveCountryFitScenario } from './countryFitScenario';
import { SiteLink } from './SiteLink';
import { PublicFooter, PublicHeader } from './PublicSiteChrome';
import { ToolCrumbs } from './ToolCrumbs';
import {
  CALC_COUNTRY_COUNT,
  CALC_DESCRIPTION,
  CALC_FAQ,
  CALC_H1,
  CALC_NEXT,
  CALC_SCALE,
  CALC_STRUCTURED_DATA,
  CALC_TITLE,
} from './salaryCalculatorData';

export { CALC_DESCRIPTION, CALC_TITLE };

interface PageProps {
  readonly onNavigate: (path: string) => void;
  readonly signedIn?: boolean;
  readonly isAdmin?: boolean;
}

const digits = (value: string) => Number.parseInt(value.replace(/\D/gu, ''), 10) || 0;
const group = (amount: number) => amount.toLocaleString('ru-RU');

/** Rows past `keep` hide behind one button; `phoneOnly` folds just on phones. */
function FoldTable({
  keep,
  label,
  phoneOnly = false,
  stack = false,
  head,
  rows,
  footer,
}: {
  readonly keep: number;
  readonly label: string;
  readonly phoneOnly?: boolean;
  readonly stack?: boolean;
  readonly head: React.ReactNode;
  readonly rows: readonly React.ReactNode[];
  readonly footer?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const folds = rows.length > keep;
  const hidden = folds && !open ? (phoneOnly ? 'sc-fx-m' : 'sc-fx') : '';
  return (
    <>
      <div className="sc-card">
        <table className={`sc-dt${stack ? ' is-stack' : ''}`}>
          <thead>{head}</thead>
          <tbody className={hidden}>{rows}</tbody>
        </table>
        {footer}
      </div>
      {folds ? (
        <button
          type="button"
          className={`sc-btn sc-fold${phoneOnly ? ' is-phone' : ''}`}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Свернуть' : label}
        </button>
      ) : null}
    </>
  );
}

function Segmented<T extends string>({
  labelId,
  items,
  value,
  onPick,
}: {
  readonly labelId: string;
  readonly items: readonly { readonly id: T; readonly label: string }[];
  readonly value: T;
  readonly onPick: (id: T) => void;
}) {
  return (
    <div className="sc-seg" role="group" aria-labelledby={labelId}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={item.id === value}
          onClick={() => onPick(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

const MODES: readonly { id: CalcMode; label: string }[] = [
  { id: 'gross', label: 'Зарплата до налогов' },
  { id: 'net', label: 'Сумма на руки' },
];

function OutputRows({ result }: { readonly result: CalcResult }) {
  const { country } = result;
  const ru = country.code === 'RU';
  return (
    <>
      <div className="sc-r2">
        <span>
          {ru ? 'НДФЛ за год' : 'Налоги и взносы за год'} ({result.taxRatePct}&nbsp;%)
        </span>
        <b>{formatCalcMoney(result.annualTax, country.symbol)}</b>
      </div>
      {result.contributions > 0 ? (
        <div className="sc-r2 sc-hide-m">
          <span>Из них социальные взносы</span>
          <b>{formatCalcMoney(result.contributions, country.symbol)}</b>
        </div>
      ) : null}
      <div className="sc-r2 sc-hide-m">
        <span>На руки за год</span>
        <b>{formatCalcMoney(result.netYear, country.symbol)}</b>
      </div>
      {ru ? (
        <div className="sc-r2">
          <span>Ставка 15 % с месяца</span>
          <b>{result.raisedFrom ?? 'не выросла'}</b>
        </div>
      ) : null}
    </>
  );
}

function outputLabel(mode: CalcMode, ru: boolean): string {
  if (mode === 'net') return 'Зарплата до налогов в месяц';
  return ru ? 'На руки в месяц, в среднем за год' : 'На руки в месяц';
}

function Output({
  result,
  mode,
  onNavigate,
  onShare,
  copied,
}: {
  readonly result: CalcResult;
  readonly mode: CalcMode;
  readonly onNavigate: (path: string) => void;
  readonly onShare: () => void;
  readonly copied: boolean;
}) {
  const { country } = result;
  const ru = country.code === 'RU';
  const label = copied ? 'Ссылка скопирована' : 'Скопировать ссылку на расчёт';
  const big =
    mode === 'net'
      ? formatCalcMoney(result.gross, country.symbol)
      : formatCalcMoney(result.netMonthly, country.symbol);
  const bigLabel = outputLabel(mode, ru);
  return (
    <div className="sc-out" aria-live="polite">
      <span className="sc-label">{bigLabel}</span>
      <span className="sc-big">{big}</span>
      <OutputRows result={result} />
      <div className="sc-act">
        <SiteLink to={calcCatalogHref()} onNavigate={onNavigate} className="sc-btn is-primary">
          Смотреть вакансии
        </SiteLink>
        <button
          type="button"
          className="sc-btn sc-share"
          aria-label={label}
          title={label}
          onClick={onShare}
        >
          <PaperPlaneTilt size={16} weight="regular" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function MonthsTable({ result }: { readonly result: CalcResult }) {
  const { symbol } = result.country;
  const money = (value: number) => formatCalcMoney(value, symbol);
  return (
    <FoldTable
      keep={3}
      label="Все 12 месяцев"
      head={
        <tr>
          <th>Месяц</th>
          <th className="n">Доход с начала года</th>
          <th className="n">Ставка</th>
          <th className="n">НДФЛ</th>
          <th className="n">На руки</th>
        </tr>
      }
      rows={result.months.map((row) => (
        <tr key={row.month}>
          <td>{row.month}</td>
          <td className="n">{money(row.cumulative)}</td>
          <td className={`n${row.raised ? ' hl' : ''}`}>{row.rate}&nbsp;%</td>
          <td className="n">{money(row.tax)}</td>
          <td className="n">{money(row.net)}</td>
        </tr>
      ))}
    />
  );
}

function QuickTable() {
  const rows = CALC_QUICK_AMOUNTS.map((amount) => {
    const r = calculateSalary('RU', amount, 'gross');
    const money = (value: number) => formatCalcMoney(value, '₽');
    return (
      <tr key={amount}>
        <td>{money(amount)}</td>
        <td className="n" data-l="НДФЛ">
          {money(r.annualTax / 12)}
        </td>
        <td className="n" data-l="На руки">
          <b>{money(r.netMonthly)}</b>
        </td>
      </tr>
    );
  });
  return (
    <FoldTable
      keep={3}
      phoneOnly
      stack
      label="Все суммы"
      head={
        <tr>
          <th>До налогов в месяц</th>
          <th className="n">НДФЛ в месяц, в среднем</th>
          <th className="n">На руки в месяц, в среднем</th>
        </tr>
      }
      rows={rows}
      footer={
        <div className="sc-card-f">
          При зарплате выше 200 000 ₽ в месяц доход за год превышает 2,4 млн ₽, и с превышения берут
          15 %. Источник ставок: ФНС России.
        </div>
      }
    />
  );
}

function writeCalcUrl(next: { country: CalcCountry; mode: CalcMode; amount: number }) {
  window.history.replaceState(window.history.state, '', `${CALC_PATH}${calcQueryString(next)}`);
}

function useCalcQuerySync(
  setCountry: (c: CalcCountry) => void,
  setMode: (m: CalcMode) => void,
  setAmount: (n: number) => void,
  setShowAllCountries: (b: boolean) => void,
) {
  useEffect(() => {
    const query = parseCalcQuery(window.location.search);
    if (query.country) {
      setCountry(query.country);
      if (!calcCountry(query.country)?.primary) setShowAllCountries(true);
    }
    if (query.mode) setMode(query.mode);
    setAmount(query.amount ?? (query.country ? calcCountry(query.country)!.defaultGross : 300000));
  }, [setCountry, setMode, setAmount, setShowAllCountries]);
}

function copyShareUrl(
  next: { country: CalcCountry; mode: CalcMode; amount: number },
  setCopied: (b: boolean) => void,
) {
  writeCalcUrl(next);
  const done = () => {
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };
  if (navigator.clipboard) navigator.clipboard.writeText(window.location.href).then(done, done);
  else done();
}

function useBudgetAndCompare(netMonthly: number) {
  const [expenses, setExpenses] = useState<readonly string[]>(['', '', '']);
  const [compareCountry, setCompareCountry] = useState<CalcCountry>('DE');
  const [compareAmount, setCompareAmount] = useState(5000);
  const compareResult = useMemo(
    () => calculateSalary(compareCountry, compareAmount, 'gross'),
    [compareCountry, compareAmount],
  );
  const budget = useMemo(
    () =>
      calculateMonthlyBudget(
        netMonthly,
        expenses.map((v) => digits(v)),
      ),
    [netMonthly, expenses],
  );
  return {
    expenses,
    budget,
    compareCountry,
    compareAmount,
    setCompareAmount,
    compareResult,
    resetExpenses: () => setExpenses(['', '', '']),
    setExpenseAt: (i: number, value: string) =>
      setExpenses((prev) => prev.map((item, at) => (at === i ? value : item))),
    pickCompareCountry: (next: CalcCountry) => {
      setCompareCountry(next);
      setCompareAmount(calcCountry(next)!.defaultGross);
    },
  };
}

function useCalculator() {
  const [country, setCountry] = useState<CalcCountry>('RU');
  const [mode, setMode] = useState<CalcMode>('gross');
  const [amount, setAmount] = useState(300000);
  const [showAllCountries, setShowAllCountries] = useState(false);
  const [copied, setCopied] = useState(false);
  useCalcQuerySync(setCountry, setMode, setAmount, setShowAllCountries);
  const result = useMemo(() => calculateSalary(country, amount, mode), [country, amount, mode]);
  const side = useBudgetAndCompare(result.netMonthly);
  return {
    ...side,
    country,
    mode,
    amount,
    showAllCountries,
    setShowAllCountries,
    result,
    copied,
    pickCountry: (next: CalcCountry) => {
      const value = calcCountry(next)!.defaultGross;
      setCountry(next);
      setAmount(value);
      side.resetExpenses();
      writeCalcUrl({ country: next, mode, amount: value });
    },
    pickMode: (next: CalcMode) => {
      setMode(next);
      writeCalcUrl({ country, mode: next, amount });
    },
    typeAmount: (value: string) => {
      const next = digits(value);
      setAmount(next);
      writeCalcUrl({ country, mode, amount: next });
    },
    share: () => copyShareUrl({ country, mode, amount }, setCopied),
  };
}

function CountryPickerField({ calc }: { readonly calc: ReturnType<typeof useCalculator> }) {
  const { country, showAllCountries, setShowAllCountries, pickCountry } = calc;
  const countries = showAllCountries ? CALC_COUNTRIES : CALC_COUNTRIES.filter((c) => c.primary);
  return (
    <div className="sc-field">
      <div className="sc-field-head">
        <span className="sc-lab" id="sc-cc">
          Страна
        </span>
        <button
          type="button"
          className="sc-toggle-countries"
          aria-expanded={showAllCountries}
          onClick={() => setShowAllCountries(!showAllCountries)}
        >
          {showAllCountries ? 'Основные 6' : 'Все 13 стран'}
        </button>
      </div>
      <Segmented
        labelId="sc-cc"
        items={countries.map((c) => ({ id: c.code, label: c.label }))}
        value={country}
        onPick={pickCountry}
      />
    </div>
  );
}

function CalcForm({ calc }: { readonly calc: ReturnType<typeof useCalculator> }) {
  const { mode } = calc;
  return (
    <form className="sc-in" onSubmit={(event) => event.preventDefault()}>
      <CountryPickerField calc={calc} />
      <div className="sc-field">
        <span className="sc-lab" id="sc-dir">
          Считать от
        </span>
        <Segmented labelId="sc-dir" items={MODES} value={mode} onPick={calc.pickMode} />
      </div>
      <div className="sc-field">
        <label htmlFor="sc-g">
          {mode === 'gross' ? 'Зарплата до налогов в месяц' : 'Сумма на руки в месяц'}
        </label>
        <div className="sc-money">
          <input
            className="sc-input"
            id="sc-g"
            inputMode="numeric"
            value={group(calc.amount)}
            onChange={(event) => calc.typeAmount(event.target.value)}
          />
          <span>{calc.result.country.symbol}</span>
        </div>
      </div>
      <p className="sc-small">{calc.result.country.note}</p>
    </form>
  );
}

function UnderLinks({ result }: { readonly result: CalcResult }) {
  const source = result.sources[0];
  return (
    <div className="sc-under">
      <p className="sc-small">
        {source
          ? `Источник: ${source.title}. Расчёт для найма, без ИП и digital nomad.`
          : 'Расчёт для найма.'}
      </p>
    </div>
  );
}

function PersonalBudgetCard({
  calc,
  onSave,
}: {
  readonly calc: ReturnType<typeof useCalculator>;
  readonly onSave: () => void;
}) {
  const { result, expenses, setExpenseAt, budget } = calc;
  const sym = result.country.symbol;
  return (
    <div className="sc-card sc-extra-panel">
      <div className="sc-extra-head">
        <h2 id="sc-budget-title" className="sc-h3">
          Личные расходы и остаток
        </h2>
        <span className="sc-budget-total">
          Остаток: <b>{formatCalcMoney(Math.max(0, budget.remainder), sym)}</b>
          {budget.remainder < 0 ? ' (дефицит)' : ''}
        </span>
      </div>
      <div className="sc-budget-inputs">
        {['Аренда', 'Страховка', 'Прочее'].map((label, index) => (
          <label key={label} className="sc-mini-field">
            <span>
              {label}, {sym}
            </span>
            <input
              className="sc-mini-input"
              inputMode="numeric"
              placeholder="0"
              value={expenses[index]}
              onChange={(event) => setExpenseAt(index, event.target.value)}
            />
          </label>
        ))}
      </div>
      <div className="sc-card-f sc-extra-foot">
        <button type="button" className="sc-link-btn" onClick={onSave}>
          Сохранить страну для подбора вакансий
        </button>
      </div>
    </div>
  );
}

function CountrySourcesList({ result }: { readonly result: CalcResult }) {
  return (
    <div className="sc-sources-list">
      <span className="sc-lab">Источники для страны «{result.country.label}»</span>
      <ul>
        {result.sources.map((src) => (
          <li key={src.url}>
            <a href={src.url} target="_blank" rel="noopener noreferrer">
              {src.title}
            </a>{' '}
            ({src.dataYear}, проверено {src.retrievedAt})
          </li>
        ))}
      </ul>
    </div>
  );
}

function CountryCompareDetails({ calc }: { readonly calc: ReturnType<typeof useCalculator> }) {
  const { result, compareCountry, compareAmount, compareResult } = calc;
  return (
    <details className="sc-card sc-extra-details">
      <summary>Сравнение и источники ставок</summary>
      <div className="sc-compare-body">
        <div className="sc-field">
          <span className="sc-lab" id="sc-cc2">
            Вторая страна
          </span>
          <Segmented
            labelId="sc-cc2"
            items={CALC_COUNTRIES.map((c) => ({ id: c.code, label: c.label }))}
            value={compareCountry}
            onPick={calc.pickCompareCountry}
          />
        </div>
        <div className="sc-compare-row">
          <label className="sc-mini-field" htmlFor="sc-g2">
            <span>Зарплата до налогов, {compareResult.country.symbol}/мес</span>
            <input
              id="sc-g2"
              className="sc-mini-input"
              inputMode="numeric"
              value={group(compareAmount)}
              onChange={(event) => calc.setCompareAmount(digits(event.target.value))}
            />
          </label>
          <div className="sc-compare-stat">
            <span>На руки в месяц</span>
            <b>{formatCalcMoney(compareResult.netMonthly, compareResult.country.symbol)}</b>
            <small>Нагрузка: {compareResult.taxRatePct} %</small>
          </div>
        </div>
        <CountrySourcesList result={result} />
      </div>
    </details>
  );
}

function BudgetAndCompareSection({
  calc,
  signedIn,
  onNavigate,
}: {
  readonly calc: ReturnType<typeof useCalculator>;
  readonly signedIn: boolean;
  readonly onNavigate: (path: string) => void;
}) {
  const saveAndContinue = () => {
    saveCountryFitScenario({
      countryCode: calc.result.country.code,
      grossAnnualIncome: calc.result.gross * 12,
      currency: calc.result.country.currency,
    });
    onNavigate(signedIn ? '/app' : '/signup?from=calc');
  };
  return (
    <section className="sc-s" aria-labelledby="sc-budget-title">
      <div className="sc-wrap">
        <div className="sc-extras-grid">
          <PersonalBudgetCard calc={calc} onSave={saveAndContinue} />
          <CountryCompareDetails calc={calc} />
        </div>
      </div>
    </section>
  );
}

function Calculator({
  onNavigate,
  signedIn,
}: {
  readonly onNavigate: (path: string) => void;
  readonly signedIn: boolean;
}) {
  const calc = useCalculator();
  const { result, mode, country } = calc;
  return (
    <>
      <section className="sc-calc">
        <div className="sc-wrap">
          <div className="sc-box">
            <CalcForm calc={calc} />
            <Output
              result={result}
              mode={mode}
              onNavigate={onNavigate}
              onShare={calc.share}
              copied={calc.copied}
            />
          </div>
          <UnderLinks result={result} />
        </div>
      </section>
      {country === 'RU' ? (
        <section className="sc-s">
          <div className="sc-wrap">
            <div className="sc-months" id="months">
              <h2 className="sc-h3">По месяцам</h2>
              <MonthsTable result={result} />
            </div>
          </div>
        </section>
      ) : null}
      <BudgetAndCompareSection calc={calc} signedIn={signedIn} onNavigate={onNavigate} />
    </>
  );
}

function Sh({
  title,
  text,
  one = false,
}: {
  readonly title: string;
  readonly text?: string;
  readonly one?: boolean;
}) {
  return (
    <div className={`sc-sh${one ? ' is-one' : ''}`}>
      <div>
        <h2>{title}</h2>
      </div>
      {text ? <p>{text}</p> : null}
    </div>
  );
}

function ScaleSection() {
  return (
    <section className="sc-s">
      <div className="sc-wrap">
        <Sh
          title="Ставки НДФЛ 2026, таблица"
          text={`Прогрессивная ставка НДФЛ в 2026 году растёт с доходом за год. При 3 млн ₽ 13 % берут с первых ${(RU_HIGH_RATE_FROM / 1e6).toLocaleString('ru-RU')} млн ₽, а 15 % с оставшихся ${((3_000_000 - RU_HIGH_RATE_FROM) / 1e3).toLocaleString('ru-RU')} тыс. ₽.`}
        />
        <div className="sc-scale">
          {CALC_SCALE.map((band, index) => (
            <div key={band.rate} className={index === 0 ? 'me' : undefined}>
              <b>{band.rate}</b>
              <span>{band.range}</span>
            </div>
          ))}
        </div>
        <p className="sc-src">
          Источник:{' '}
          <a href="https://www.nalog.gov.ru/rn26/news/activities_fts/16653428/" rel="noopener">
            ФНС России, ставки НДФЛ по основной налоговой базе в 2026 году
          </a>
          .
        </p>
      </div>
    </section>
  );
}

function NextSection({ onNavigate }: { readonly onNavigate: (path: string) => void }) {
  return (
    <section className="sc-s">
      <div className="sc-wrap">
        <Sh title="Что дальше" one />
        <div className="sc-hint">
          {CALC_NEXT.map((item) => (
            <SiteLink key={item.href} to={item.href} onNavigate={onNavigate}>
              <b>{item.title}</b>
              <span>{item.text}</span>
            </SiteLink>
          ))}
        </div>
      </div>
    </section>
  );
}

function FaqSection() {
  return (
    <section className="sc-s">
      <div className="sc-wrap">
        <Sh title="Вопросы о расчёте зарплаты" one />
        <div className="sc-faq">
          {[CALC_FAQ.slice(0, 3), CALC_FAQ.slice(3)].map((column) => (
            <div key={column[0].q}>
              {column.map((item) => (
                <details key={item.q} className="sc-q" open={item === CALC_FAQ[0]}>
                  <summary>{item.q}</summary>
                  <div className="sc-a">{item.a}</div>
                </details>
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Lower({ onNavigate }: { readonly onNavigate: (path: string) => void }) {
  return (
    <>
      <section className="sc-s">
        <div className="sc-wrap">
          <Sh
            title="Зарплата на руки в России"
            text="Налоговый резидент РФ, без вычетов, ставки 2026 года."
          />
          <QuickTable />
        </div>
      </section>
      <ScaleSection />
      <NextSection onNavigate={onNavigate} />
      <FaqSection />
    </>
  );
}

function Hero({ onNavigate }: { readonly onNavigate: (path: string) => void }) {
  return (
    <section className="sc-hero">
      <div className="sc-wrap">
        <h1>{CALC_H1}</h1>
        <p className="sc-lead">
          Расчёт зарплаты на руки в {CALC_COUNTRY_COUNT} странах. НДФЛ России по месяцам и ещё{' '}
          {CALC_COUNTRY_COUNT - 1} стран по ставкам 2026 года. Выбираете страну для работы?{' '}
          <SiteLink to="/tools/relocation" onNavigate={onNavigate}>
            Оцените пути переезда
          </SiteLink>
          .
        </p>
      </div>
    </section>
  );
}

export function SalaryCalculatorPage({ onNavigate, signedIn = false, isAdmin = false }: PageProps) {
  useEffect(() => {
    document.title = CALC_TITLE;
  }, []);
  return (
    <div className="ps sc-page">
      <a className="ps-skip" href="#main">
        К содержимому
      </a>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(CALC_STRUCTURED_DATA).replace(/</gu, '\\u003c'),
        }}
      />
      <PublicHeader
        onNavigate={onNavigate}
        onLanding={false}
        signedIn={signedIn}
        isAdmin={isAdmin}
        current="tools"
      />
      <main id="main">
        <ToolCrumbs trail={[{ label: 'Калькулятор зарплаты на руки' }]} />
        <Hero onNavigate={onNavigate} />
        <Calculator onNavigate={onNavigate} signedIn={signedIn} />
        <Lower onNavigate={onNavigate} />
      </main>
      <PublicFooter onNavigate={onNavigate} onLanding={false} signedIn={signedIn} planBar />
    </div>
  );
}
