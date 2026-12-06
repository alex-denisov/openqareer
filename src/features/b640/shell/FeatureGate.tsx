import type { ReactNode } from 'react';
import { useTariffFeature } from '../../tariffs/useTariffFeature';
import { Icon } from '../kit/Icon';
import { buildNodePath, type B640Node } from '../routes';
import { Link } from './Link';
import { NODE_FEATURE } from './nodeFeatures';

/** Закрытая функция: на каком тарифе она есть и переход на тарифы (макеты B832, R4 и R6). */
export function FeatureLocked({
  node,
  label,
  planName,
}: {
  readonly node: B640Node;
  readonly label: string;
  readonly planName: string;
}) {
  return (
    <div
      className="page"
      data-b640-node={node.code}
      data-b640-section={node.section}
      data-feature-locked=""
    >
      <section className="b640-stub" aria-labelledby={`b640-locked-${node.code}`}>
        <h2 id={`b640-locked-${node.code}`}>{`${label}: на тарифе ${planName}`}</h2>
        <p>{`Эта функция открывается на тарифе ${planName} и выше.`}</p>
        <Link className="btn is-primary" to={buildNodePath('t01')}>
          <Icon name="wallet" />
          {`Перейти на ${planName}`}
        </Link>
      </section>
    </div>
  );
}

/** Показывает экран узла, если функция открыта на тарифе, и замок с кнопкой «Тарифы», если закрыта. */
export function FeatureGate({
  node,
  loading,
  children,
}: {
  readonly node: B640Node;
  readonly loading: ReactNode;
  readonly children: ReactNode;
}) {
  const access = useTariffFeature(NODE_FEATURE[node.code] ?? null);
  if (access.state === 'loading') return <>{loading}</>;
  if (access.state === 'locked') {
    return <FeatureLocked node={node} label={access.label} planName={access.requiredPlanName} />;
  }
  return <>{children}</>;
}
