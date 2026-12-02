/** Прямоугольник в координатах окна браузера. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Видимая область: от шапки до нижнего меню; `top` и `bottom` — занятые края. */
export interface HintViewport {
  readonly width: number;
  readonly height: number;
  readonly top: number;
  readonly bottom: number;
}

export interface HintPlacement {
  readonly top: number;
  readonly left: number;
  /** Где стрелка по горизонтали от левого края окна. */
  readonly arrowX: number;
  /** Окно под целью, над ней или внутри неё (стрелки нет). */
  readonly side: 'below' | 'above' | 'in';
}

const GAP = 10;
const EDGE = 12;
const ARROW_PAD = 20;

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), Math.max(min, max));

/** Цель целиком в видимой области; слишком большая цель считается видимой, если пересекает её. */
export function isFullyVisible(target: Box, view: HintViewport): boolean {
  const areaTop = view.top;
  const areaBottom = view.height - view.bottom;
  const bottom = target.top + target.height;
  if (target.height > areaBottom - areaTop) return target.top < areaBottom && bottom > areaTop;
  return target.top >= areaTop && bottom <= areaBottom;
}

/** Окно подсказки всегда целиком в видимой области, как требует правило B594. */
export function placeHint(
  target: Box,
  size: { readonly width: number; readonly height: number },
  view: HintViewport,
): HintPlacement {
  const areaTop = view.top + EDGE;
  const areaBottom = view.height - view.bottom - EDGE;
  const left = clamp(target.left, EDGE, view.width - size.width - EDGE);
  const center = target.left + target.width / 2;
  const arrowX = clamp(center - left, ARROW_PAD, size.width - ARROW_PAD);
  const belowTop = target.top + target.height + GAP;
  const aboveTop = target.top - GAP - size.height;
  if (belowTop + size.height <= areaBottom && belowTop >= areaTop)
    return { top: belowTop, left, arrowX, side: 'below' };
  if (aboveTop >= areaTop && aboveTop + size.height <= areaBottom)
    return { top: aboveTop, left, arrowX, side: 'above' };
  const visibleBottom = Math.min(target.top + target.height, areaBottom);
  const top = clamp(visibleBottom - size.height - EDGE, areaTop, areaBottom - size.height);
  return { top, left, arrowX, side: 'in' };
}
