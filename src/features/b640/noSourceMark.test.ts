import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Правило владельца: никаких пометок источника вроде «с ваших слов» в интерфейсе. */
const MARK = ['с ваших', 'слов'].join(' ');
const ROOT = join(__dirname, '..', '..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(tsx?|css)$/u.test(entry.name) ? [path] : [];
  });
}

describe('пометки источника', () => {
  it('в src нет «с ваших слов»', () => {
    const found = sources(ROOT).filter(
      (path) =>
        path !== __filename && readFileSync(path, 'utf8').toLocaleLowerCase('ru').includes(MARK),
    );
    expect(found.map((path) => path.slice(ROOT.length + 1))).toEqual([]);
  });
});
