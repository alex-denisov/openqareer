/**
 * B817 stage 2: after an admin renames a company, vacancies that still carry
 * the old wording (aggregators, earlier reads) are the same company. Clustering
 * compares names after this resolution. Only renames are resolved here; the
 * «Другие названия» an admin adds by hand (a division like «Пятерочка» of «X5»)
 * link vacancies to the company elsewhere and keep their own name for candidates.
 */
let renamed: ReadonlyMap<string, string> = new Map();

export function companyAliasKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/g, ' ')
    .trim();
}

export function setRenamedCompanyAliases(aliasToCurrent: ReadonlyMap<string, string>): void {
  renamed = aliasToCurrent;
}

export function resolveRenamedCompany(name: string): string {
  return renamed.get(companyAliasKey(name)) ?? name;
}
