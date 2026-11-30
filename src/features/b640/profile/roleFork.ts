/** B811: выбирать есть из чего, когда в местах работы две разные должности. */
export function hasRoleFork(rows: readonly { readonly title: string }[]): boolean {
  const titles = rows
    .map((row) => row.title.trim().toLocaleLowerCase('ru'))
    .filter((title) => title && title !== 'должность не указана');
  return new Set(titles).size > 1;
}
