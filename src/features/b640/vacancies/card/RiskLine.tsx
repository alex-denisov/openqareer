export interface RiskLineProps {
  /** Текст риска страны из `countryRiskText`; `undefined` — риска нет. */
  readonly risk: string | undefined;
}

/** v04f: риск страны строкой на карточке, в слоте вопроса макета под «Требованиями». */
export function RiskLine({ risk }: RiskLineProps) {
  if (!risk) return null;
  return (
    <div className="v4-ask">
      <div className="vg-ask" role="note">
        <p>{risk}</p>
      </div>
    </div>
  );
}
