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

const SCROLL_WAIT_MS = 700;
/** Над целью остаётся место под окно: цель не прижимается к шапке вплотную. */
const TARGET_LEAD = 24;

function scrollDone(scroller: HTMLElement | Document): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, SCROLL_WAIT_MS);
    function done() {
      clearTimeout(timer);
      scroller.removeEventListener('scrollend', done);
      resolve();
    }
    scroller.addEventListener('scrollend', done, { once: true });
  });
}

/**
 * Правило B594: сначала плавная прокрутка к цели (до `scrollend` или 700 мс), потом окно.
 * Цель встаёт под шапкой с запасом, чтобы окно поместилось рядом с ней; не докручивается
 * страница — окно встанет над целью.
 */
export async function bringIntoView(target: HTMLElement): Promise<void> {
  const view = viewportOf();
  const box = target.getBoundingClientRect();
  if (isFullyVisible(box, view)) return;
  const free = view.height - view.top - view.bottom;
  const wanted = box.height > free ? view.top + EDGE_PADDING : view.top + TARGET_LEAD;
  const delta = box.top - wanted;
  const scroller = scrollParentOf(target);
  const root = scroller === document.scrollingElement || scroller === document.body;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const behavior: ScrollBehavior = reduced ? 'auto' : 'smooth';
  const finished = reduced ? Promise.resolve() : scrollDone(root ? document : scroller);
  if (root) window.scrollBy({ top: delta, behavior });
  else scroller.scrollBy({ top: delta, behavior });
  await finished;
}

function scrollParentOf(element: HTMLElement): HTMLElement {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight)
      return node;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}
