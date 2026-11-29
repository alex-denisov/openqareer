import type { VariantWish } from '../../../../shared/textVariants';
import type { VariantControlsState } from '../apply/VariantControls';
import { Icon } from '../kit/Icon';
import { StatusLine } from '../kit/ResultLine';

/** Макет k06: «Другой вариант» без окна «Что поменять» — новый вариант готовится сразу. */
const PLAIN_WISH: VariantWish = { chips: [], text: '' };

interface ButtonProps {
  readonly variants: VariantControlsState;
  readonly disabled: boolean;
}

/** K6: «Другой вариант» в ряду действий; вариантов не осталось — кнопки нет, листание остаётся. */
export function ResumeEditVariantButton({ variants, disabled }: ButtonProps) {
  if (variants.remaining <= 0) return null;
  return (
    <button
      className="btn is-sm is-line ec-ib"
      type="button"
      aria-label="Другой вариант"
      aria-busy={variants.busy || undefined}
      disabled={disabled}
      onClick={() => variants.create(PLAIN_WISH)}
    >
      <Icon name="refresh" />
      <span className="ec-ib-l">Другой вариант</span>
      <span className="ec-tip" role="tooltip" aria-hidden="true">
        Другой вариант
      </span>
    </button>
  );
}

/** Под «Станет»: вариант готовится — строка ожидания; не собрался — причина и «Повторить». */
export function ResumeEditVariantStatus({ variants }: { readonly variants: VariantControlsState }) {
  if (variants.busy) return <StatusLine state="wait" text="Готовлю другой вариант…" />;
  if (!variants.error) return null;
  return (
    <StatusLine
      state="err"
      text={variants.error}
      action={
        <button className="res-act" type="button" onClick={() => variants.create(PLAIN_WISH)}>
          Повторить
        </button>
      }
    />
  );
}
