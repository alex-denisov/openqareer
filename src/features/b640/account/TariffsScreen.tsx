import { Fragment } from 'react';
import {
  getCandidateBillingSummary,
  type CandidateBillingSummary,
} from '../../shell/candidateBillingApi';
import type { B640Node } from '../routes';
import { Link } from '../shell/Link';
import { isPaidPlan, payUrl } from './billingModel';
import { LIVE_CONSULTANT_PRICE, LiveConsultantRequest } from './LiveConsultant';
import { ErrorLine, useLoad } from './parts';
import { renewNote, TARIFF_GRID, TARIFF_NOTE, tierPrice, type TariffGridTier } from './tariffGrid';
import './tariffs.css';

type TierState = 'now' | 'next' | 'above' | 'below';

const ORDER = TARIFF_GRID.map((tier) => tier.id);

function tierState(tier: TariffGridTier, summary: CandidateBillingSummary): TierState {
  const current = ORDER.indexOf(summary.currentPlan);
  const own = ORDER.indexOf(tier.id);
  if (own === current) return 'now';
  if (own < current) return 'below';
  return own === current + 1 ? 'next' : 'above';
}

function Buy({
  tier,
  state,
  summary,
}: {
  readonly tier: TariffGridTier;
  readonly state: TierState;
  readonly summary: CandidateBillingSummary;
}) {
  if (state === 'now') {
    const note = renewNote(summary);
    return note ? (
      <div className="buy">
        <p className="renew">
          {note} Отключить в <Link to="/app/account/billing">Аккаунте</Link>
        </p>
      </div>
    ) : null;
  }
  if ((state !== 'next' && state !== 'above') || !isPaidPlan(tier.id)) return null;
  return (
    <div className="buy">
      <Link className={state === 'next' ? 'btn is-primary' : 'btn'} to={payUrl(tier.id)}>
        Перейти на {tier.name}
      </Link>
    </div>
  );
}

function TierCard({
  tier,
  summary,
}: {
  readonly tier: TariffGridTier;
  readonly summary: CandidateBillingSummary;
}) {
  const state = tierState(tier, summary);
  const price = tierPrice(tier);
  const headingId = `b640-tier-${tier.id}`;
  const stateClass = state === 'now' || state === 'next' ? state : '';
  return (
    <article className={`tier ${stateClass}`.trim()} data-t={tier.id} aria-labelledby={headingId}>
      <h3 id={headingId}>
        {tier.name}
        {state === 'now' ? <span className="tag">Ваш тариф</span> : null}
      </h3>
      <p className="tier-line">{tier.lead}</p>
      {price ? (
        <div className="price num">
          {price}
          {tier.id === 'free' ? null : <small> в месяц</small>}
        </div>
      ) : null}
      <ul className="q">
        {tier.rows.map((item) => (
          <li key={item.label} className={item.none ? 'is-no' : undefined}>
            <span>{item.label}</span>
            <b>{item.value}</b>
            {item.example ? <span className="ex">{item.example}</span> : null}
          </li>
        ))}
      </ul>
      <Buy tier={tier} state={state} summary={summary} />
    </article>
  );
}

function Tiers({ summary }: { readonly summary: CandidateBillingSummary }) {
  const currentIndex = ORDER.indexOf(summary.currentPlan);
  const shown = TARIFF_GRID[Math.min(currentIndex + 1, TARIFF_GRID.length - 1)].name;
  const current = TARIFF_GRID[Math.max(currentIndex, 0)];
  return (
    <section className="lead tf-wrap" aria-labelledby="b640-tariffs-title">
      <h2 className="lead-title is-long" id="b640-tariffs-title">
        Сколько работы openqareer берёт на себя
      </h2>
      <div className="tf-now">
        <span>Ваш тариф</span>
        <b>{current.name}</b>
      </div>
      <div className="seg tf-seg" role="radiogroup" aria-label="Тариф">
        {TARIFF_GRID.map((tier) => (
          <Fragment key={tier.id}>
            <input
              className="vh"
              type="radio"
              name="tier"
              id={`tr-${tier.id}`}
              defaultChecked={tier.name === shown}
            />
            <label className="seg-i" htmlFor={`tr-${tier.id}`}>
              {tier.name}
            </label>
          </Fragment>
        ))}
      </div>
      <div className="tiers">
        {TARIFF_GRID.map((tier) => (
          <TierCard key={tier.id} tier={tier} summary={summary} />
        ))}
      </div>
      <p className="tf-note">{TARIFF_NOTE}</p>
      <section className="cons-card cons-slim" aria-labelledby="b640-live-title">
        <h3 id="b640-live-title">Живой консультант</h3>
        <div className="price num">{LIVE_CONSULTANT_PRICE}</div>
        <LiveConsultantRequest />
      </section>
    </section>
  );
}

/** t01 «Тарифы»: четыре тарифа по сетке B832 и заявка на живого консультанта. */
export function TariffsScreen({ node }: { readonly node: B640Node }) {
  const load = useLoad(getCandidateBillingSummary);
  return (
    <div
      className="page"
      data-b640-node={node.code}
      data-b640-section={node.section}
      aria-busy={load.state === 'loading' || undefined}
    >
      {load.state === 'error' ? (
        <ErrorLine text="Тарифы не загрузились" onRetry={load.retry} />
      ) : null}
      {load.state === 'ready' ? <Tiers summary={load.data} /> : null}
    </div>
  );
}
