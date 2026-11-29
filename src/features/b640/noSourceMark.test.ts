import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Правило владельца: никаких пометок источника в интерфейсе — ни «с ваших слов», ни чипа «Ваши правки». */
const MARKS = [
  ['с ваших', 'слов'],
  // «Ваши правки» — только название чипа в кавычках; фраза в тексте пустого состояния не пометка.
  ["'ваши", "правки'"],
  // Строка фильтров истории по источнику правки (p10) убрана целиком.
  ['"источник', 'правки"'],
  // Подпись источника у каждой правки в истории (p10): «вы», «консультант», «LinkedIn»…
  ['classname="hx-src"'],
].map((words) => words.join(' '));
const ROOT = join(__dirname, '..', '..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(tsx?|css)$/u.test(entry.name) ? [path] : [];
  });
}

describe('пометки источника', () => {
  it('в src нет пометок источника', () => {
    const found = sources(ROOT).filter(
      (path) =>
        path !== __filename &&
        MARKS.some((mark) => readFileSync(path, 'utf8').toLocaleLowerCase('ru').includes(mark)),
    );
    expect(found.map((path) => path.slice(ROOT.length + 1))).toEqual([]);
  });
});
