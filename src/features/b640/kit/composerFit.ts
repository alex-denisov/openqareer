/** Поле растёт до семи строк (макет K1c–K1f), дальше прокручивается внутри. */
export const COMPOSER_MAX_ROWS = 7;

/** Высота поля по тексту: от одной строки до семи; ставится через CSSOM. */
export function fitComposerHeight(area: HTMLTextAreaElement): void {
  const style = getComputedStyle(area);
  const lineHeight = parseFloat(style.lineHeight);
  const border = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth) || 0;
  const edges = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + border;
  area.style.height = 'auto';
  if (!Number.isFinite(lineHeight) || !Number.isFinite(edges)) return;
  const max = COMPOSER_MAX_ROWS * lineHeight + edges;
  const full = area.scrollHeight + border;
  const scrolls = full > max + 0.5;
  area.style.height = `${Math.min(full, max)}px`;
  area.style.overflowY = scrolls ? 'auto' : 'hidden';
  // Конец текста остаётся на виду, пока набираешь.
  if (scrolls) area.scrollTop = area.scrollHeight;
}
