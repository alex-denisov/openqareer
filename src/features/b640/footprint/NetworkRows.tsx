import { Fragment } from 'react';
import type {
  FootprintNetworkState,
  FootprintNetworkStatus,
} from '../../../../shared/footprintRisk';
import { Icon } from '../kit';

const STATE_TEXT: Record<FootprintNetworkState, string> = {
  found: 'Найдено',
  not_found: 'Не найдено',
  not_checked: 'Не проверено',
};

interface NetworkRowsProps {
  readonly networks: readonly FootprintNetworkStatus[] | undefined;
}

/** B668: Instagram, TikTok, YouTube, Reddit — найдено, не найдено или не проверено. */
export function NetworkRows({ networks }: NetworkRowsProps) {
  if (!networks?.length) return null;
  return (
    <>
      {networks.map((item) => (
        <Fragment key={item.network}>
          <dt>{item.label}</dt>
          <dd>
            {STATE_TEXT[item.state]}
            {item.url ? (
              <>
                {' · '}
                <a
                  className="row-act"
                  href={item.url}
                  rel="noopener noreferrer"
                  target="_blank"
                  aria-label={`Открыть ${item.label}, откроется в новой вкладке`}
                >
                  Открыть
                  <Icon name="out" />
                </a>
              </>
            ) : null}
          </dd>
        </Fragment>
      ))}
    </>
  );
}
