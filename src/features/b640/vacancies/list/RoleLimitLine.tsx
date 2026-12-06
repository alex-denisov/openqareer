import { useEffect, useState } from 'react';
import { fetchTariffQuotas, type TariffLadderState } from '../../../tariffs/tariffQuotaApi';
import { Link } from '../../kit';
import { buildNodePath } from '../../routes';

const DAY_MONTH = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });

/** Строка под фильтрами, когда роли подбора упёрлись в тариф (макеты B832, R1, R4 и R6). */
export function roleLimitText(roles: TariffLadderState['roles']): {
  readonly text: string;
  readonly cta: string | null;
} | null {
  if (roles.max === null) return null;
  const upgrade = roles.max === 1 ? 'Standard' : 'Pro';
  const cta =
    roles.selected >= roles.max
      ? `${roles.max === 1 ? 'Другие роли' : 'Все роли'} на ${upgrade}`
      : null;
  const from = roles.changeAvailableFrom ? new Date(roles.changeAvailableFrom) : null;
  if (!roles.canChange && from && !Number.isNaN(from.getTime())) {
    return { text: `Сменить роль можно ${DAY_MONTH.format(from)}`, cta };
  }
  if (roles.max === 1) return { text: 'В подборке одна роль', cta };
  return { text: `Выбрано ${roles.selected} из ${roles.max} ролей`, cta };
}

export function RoleLimitLine() {
  const [roles, setRoles] = useState<TariffLadderState['roles'] | null>(null);
  useEffect(() => {
    let active = true;
    fetchTariffQuotas()
      .then((summary) => {
        if (active) setRoles(summary.ladder?.roles ?? null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const line = roles ? roleLimitText(roles) : null;
  if (!line) return null;
  return (
    <p className="lead-sub role-limit" data-role-limit="">
      {line.text}
      {line.cta ? (
        <>
          {' · '}
          <Link to={buildNodePath('t01')}>{line.cta}</Link>
        </>
      ) : null}
    </p>
  );
}
