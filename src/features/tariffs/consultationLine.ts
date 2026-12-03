import type { TariffQuotaSummary } from './tariffQuotaApi';

const DAY_MONTH = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });

/** «Консультация в этом месяце: 40 % использовано, обновится 1 января»; без шкалы (Max) — `null`. */
export function consultationLine(summary: TariffQuotaSummary | null): string | null {
  const scale = summary?.consultation;
  if (!scale) return null;
  const date = new Date(scale.resetsAt);
  const reset = Number.isNaN(date.getTime()) ? '' : `, обновится ${DAY_MONTH.format(date)}`;
  return `Консультация в этом месяце: ${scale.usedPercent} % использовано${reset}`;
}
