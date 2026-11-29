import { Fragment } from 'react';
import type { FootprintNetworkState, FootprintNetworkStatus } from '../../../../shared/footprintRisk';
import { Icon } from '../kit';
import { dayMonth } from './footprintModel';

const STATE_TEXT: Record<FootprintNetworkState, string> = {
  found: 'Найдено',
  not_found: 'Не найдено',
  not_checked: 'Не проверено',
};

interface NetworkRowsProps {
  readonly networks: readonly FootprintNetworkStatus[] | undefined;
}

/** «Найдено · 29 ноября»; «Не проверено» — без даты, причина строкой ниже. */
function stateLine(item: FootprintNetworkStatus): string {
  const date = item.state === 'not_checked' ? null : dayMonth(item.checkedAt);
  return [STATE_TEXT[item.state], date].filter(Boolean).join(' · ');
}

/** B668: Instagram, TikTok, YouTube, Reddit — найдено, не найдено или не проверено с причиной. */
export function NetworkRows({ networks }: NetworkRowsProps) {
  if (!networks?.length) return null;
  return (
    <>
      {networks.map((item) => (
        <Fragment key={item.network}>
          <dt>{item.label}</dt>
          <dd>
            {stateLine(item)}
            {item.state === 'not_checked' && item.reason ? <span className="sub">{item.reason}</span> : null}
            {item.url ? (
              <span className="sub">
                <a className="row-act" href={item.url} rel="noopener noreferrer" target="_blank"
                  aria-label={`Открыть ${item.label}, откроется в новой вкладке`}>
                  Открыть
                  <Icon name="out" />
                </a>
              </span>
            ) : null}
          </dd>
        </Fragment>
      ))}
    </>
  );
}
