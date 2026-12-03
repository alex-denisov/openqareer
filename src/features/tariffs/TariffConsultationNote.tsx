import { consultationLine } from './consultationLine';
import { useTariffQuotas } from './useTariffQuotas';

/** Шкала консультации в панели консультанта: показывается, когда объём на исходе (с 80 %) или исчерпан. */
export function TariffConsultationNote({ refreshKey }: { readonly refreshKey?: unknown }) {
  const summary = useTariffQuotas(refreshKey);
  const state = summary?.consultation?.state;
  if (!summary || summary.unlimited || !state || state === 'ok') return null;
  return (
    <p className={`career-quota-note${state === 'full' ? ' is-exhausted' : ''}`}>
      {consultationLine(summary)}
    </p>
  );
}
