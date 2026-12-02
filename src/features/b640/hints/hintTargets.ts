import { isFullyVisible, type HintViewport } from './hintPlacement';
import type { HintStep } from './hintSteps';

const EDGE_PADDING = 8;

/** Первая видимая в вёрстке цель шага: скрытые и нулевые элементы не годятся. */
export function resolveTarget(step: HintStep, root: ParentNode = document): HTMLElement | null {
  for (const selector of step.targets) {
    for (const element of root.querySelectorAll<HTMLElement>(selector)) {
      const box = element.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) return element;
    }
  }
  return null;
}

/** Занятые края окна: шапка сверху и нижнее меню на 390. */
export function viewportOf(root: ParentNode = document): HintViewport {
  const top = root.querySelector<HTMLElement>('.b640 .topbar')?.getBoundingClientRect();
  const bottomNav = root.querySelector<HTMLElement>('.b640 .bottomnav');
  const bottom =
    bottomNav && getComputedStyle(bottomNav).display !== 'none'
      ? bottomNav.getBoundingClientRect()
      : null;
  return {
    width: document.documentElement.clientWidth,
    height: window.innerHeight,
    top: top ? Math.max(0, top.bottom) : 0,
    bottom: bottom ? Math.max(0, window.innerHeight - bottom.top) : 0,
  };
}

/**
 * Правило B594: сначала цель в видимой области (прокрутка к ней), потом окно.
 * Прокрутка мгновенная — окно не должно ждать анимацию.
 */
export function bringIntoView(target: HTMLElement): void {
  const view = viewportOf();
  if (isFullyVisible(target.getBoundingClientRect(), view)) return;
  const box = target.getBoundingClientRect();
  const free = view.height - view.top - view.bottom;
  // Высокая цель: к её началу; остальные — на середину свободной области.
  const wanted = box.height > free ? view.top + EDGE_PADDING : view.top + (free - box.height) / 2;
  const scroller = scrollParentOf(target);
  const delta = box.top - wanted;
  if (scroller === document.scrollingElement || scroller === document.body)
    window.scrollBy(0, delta);
  else scroller.scrollTop += delta;
}

function scrollParentOf(element: HTMLElement): HTMLElement {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight)
      return node;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}
