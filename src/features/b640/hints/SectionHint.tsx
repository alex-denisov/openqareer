import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import type { HintSection } from '../../../../shared/sectionHints';
import { Button } from '../kit';
import { placeHint, type HintPlacement } from './hintPlacement';
import type { HintStep } from './hintSteps';
import { bringIntoView, resolveTarget, viewportOf } from './hintTargets';
import { useSectionHint } from './useSectionHint';
import './hints.css';

const TARGET_CLASS = 'rw-target';

/**
 * Окно по цели шага. Смена шага: цель в видимую область (прокрутка), потом окно;
 * цель подсвечена, пока шаг открыт. Цель пропала — следующий шаг или конец.
 */
function usePlacement(
  box: RefObject<HTMLDivElement | null>,
  step: HintStep,
  skip: () => void,
): HintPlacement | null {
  const [placed, setPlaced] = useState<HintPlacement | null>(null);
  /** Пока идёт прокрутка к цели, окно не двигается за ней. */
  const settled = useRef(false);
  const place = useCallback(() => {
    const target = resolveTarget(step);
    const node = box.current;
    if (!target || !node) return;
    const size = { width: node.offsetWidth, height: node.offsetHeight };
    setPlaced(placeHint(target.getBoundingClientRect(), size, viewportOf()));
  }, [box, step]);
  useLayoutEffect(() => {
    const target = resolveTarget(step);
    if (!target) {
      skip();
      return undefined;
    }
    target.classList.add(TARGET_CLASS);
    // Окно прячется на время прокрутки и встаёт, когда цель на месте.
    setPlaced(null);
    settled.current = false;
    let alive = true;
    void bringIntoView(target).then(() => {
      if (!alive) return;
      settled.current = true;
      place();
    });
    return () => {
      alive = false;
      target.classList.remove(TARGET_CLASS);
    };
  }, [step, skip, place]);
  useEffect(() => {
    const again = () => settled.current && place();
    window.addEventListener('resize', again);
    window.addEventListener('scroll', again, true);
    return () => {
      window.removeEventListener('resize', again);
      window.removeEventListener('scroll', again, true);
    };
  }, [place]);
  return placed;
}

/** Escape закрывает; фокус уходит в окно, а по закрытию возвращается туда, где был. */
function useDialogFocus(
  box: RefObject<HTMLDivElement | null>,
  focusKey: number,
  ready: boolean,
  onClose: () => void,
): void {
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    if (ready)
      box.current
        ?.querySelector<HTMLElement>('[data-hint-primary]')
        ?.focus({ preventScroll: true });
  }, [box, focusKey, ready]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
}

function placementStyle(placed: HintPlacement | null): CSSProperties {
  if (!placed) return { visibility: 'hidden' };
  return { top: placed.top, left: placed.left, '--ax': `${placed.arrowX}px` } as CSSProperties;
}

function HintBody({
  step,
  index,
  total,
  titleId,
  textId,
  onNext,
  onClose,
}: {
  readonly step: HintStep;
  readonly index: number;
  readonly total: number;
  readonly titleId: string;
  readonly textId: string;
  readonly onNext: () => void;
  readonly onClose: () => void;
}) {
  const last = index === total - 1;
  return (
    <>
      <p className="rw-hn num">{`Шаг ${index + 1} из ${total}`}</p>
      <h2 className="rw-ht" id={titleId}>
        {step.title}
      </h2>
      <p className="rw-hp" id={textId}>
        {step.result}
      </p>
      <div className="rw-ha">
        {last ? null : (
          <Button variant="quiet" onClick={onClose}>
            Скрыть
          </Button>
        )}
        <Button variant="primary" data-hint-primary="" onClick={last ? onClose : onNext}>
          {last ? 'Готово' : 'Далее'}
        </Button>
      </div>
    </>
  );
}

/** Окно подсказки: шаги по очереди, всегда в видимой области, вёрстку не двигает. */
function HintWindow({
  steps,
  onClose,
}: {
  readonly steps: readonly HintStep[];
  readonly onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const textId = useId();
  const step = steps[index]!;
  const last = index === steps.length - 1;
  const skip = useCallback(
    () => (last ? onClose() : setIndex((value) => value + 1)),
    [last, onClose],
  );
  const placed = usePlacement(box, step, skip);
  useDialogFocus(box, index, placed !== null, onClose);
  return (
    <div
      ref={box}
      className={placed?.side === 'in' ? 'rw-hint is-in' : 'rw-hint'}
      data-side={placed?.side}
      data-rw-hint=""
      role="dialog"
      aria-labelledby={titleId}
      aria-describedby={textId}
      style={placementStyle(placed)}
    >
      <HintBody
        step={step}
        index={index}
        total={steps.length}
        titleId={titleId}
        textId={textId}
        onNext={() => setIndex(index + 1)}
        onClose={onClose}
      />
    </div>
  );
}

function SectionHintFlow({ section }: { readonly section: HintSection }) {
  const steps = useSectionHint(section);
  const [closed, setClosed] = useState(false);
  const close = useCallback(() => setClosed(true), []);
  if (!steps || closed) return null;
  return <HintWindow steps={steps} onClose={close} />;
}

/** B594: подсказка раздела при первом заходе; вход — узел-корень раздела. */
export function SectionHint({ section }: { readonly section: HintSection }) {
  return <SectionHintFlow key={section} section={section} />;
}
