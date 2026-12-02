/**
 * B817 stage 3: safe, deterministic clean-up of directory names. A rule fires only
 * when the result is certainly the same company written without noise; anything
 * that could change the meaning is left to the admin's proposal list.
 */
export type CleanupRule = 'invisible' | 'leading_mark' | 'outer_quotes' | 'careers_tail';

export interface SafeClean {
  readonly after: string;
  readonly rules: readonly CleanupRule[];
}

/** Zero-width, bidi and control characters: they make two equal names look different. */
function isInvisible(code: number): boolean {
  return (
    code < 0x20 ||
    code === 0x7f ||
    code === 0xad ||
    code === 0xfeff ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2064)
  );
}
/** No-break and other odd spaces become a plain space. */
function isOddSpace(code: number): boolean {
  return (
    [0x09, 0x0a, 0x0d].includes(code) ||
    code === 0xa0 ||
    (code >= 0x2000 && code <= 0x200a) ||
    [0x202f, 0x205f, 0x3000].includes(code)
  );
}

function stripInvisible(value: string): string {
  return [...value]
    .map((ch) => (isOddSpace(ch.codePointAt(0) ?? 0) ? ' ' : ch))
    .filter((ch) => !isInvisible(ch.codePointAt(0) ?? 0))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}
const CAREERS_TAIL = /[\s\-–—|:,]+(?:careers?|jobs?|вакансии|карьера)\s*$/iu;
/** Marks that never begin a real name. «+», «&», «@», digits and brackets can, so they stay. */
const LEADING_MARK = /^[\s.,;:!?*#·•–—\-_~|/\\'`]+/u;
const QUOTE_PAIRS: readonly (readonly [string, string])[] = [
  ['«', '»'],
  ['"', '"'],
  ['“', '”'],
  ['„', '“'],
  ["'", "'"],
];
const MIN_LETTERS = 2;

const letters = (value: string): number => (value.match(/[\p{L}\p{N}]/gu) ?? []).length;

function stripOuterQuotes(value: string): string | null {
  for (const [open, close] of QUOTE_PAIRS) {
    if (!value.startsWith(open) || !value.endsWith(close) || value.length < 3) continue;
    const inner = value.slice(1, -1);
    // A quote inside means the outer pair is not a wrapper («A» и «B»).
    if (inner.includes(open) || inner.includes(close)) continue;
    return inner.trim();
  }
  return null;
}

/** `null` when the name needs nothing. Idempotent: a cleaned name cleans to `null`. */
export function safeClean(name: string): SafeClean | null {
  let value = name;
  const rules: CleanupRule[] = [];
  const apply = (rule: CleanupRule, next: string | null): void => {
    if (next === null || next === value || letters(next) < MIN_LETTERS) return;
    value = next;
    if (!rules.includes(rule)) rules.push(rule);
  };
  apply('invisible', stripInvisible(value));
  // Quotes, mark and tail wrap each other («.Name Careers»): a few passes reach the fixed point.
  for (let pass = 0; pass < 3; pass += 1) {
    const before = value;
    apply('outer_quotes', stripOuterQuotes(value));
    apply('careers_tail', value.replace(CAREERS_TAIL, '').trim());
    apply('leading_mark', value.replace(LEADING_MARK, '').trim());
    if (value === before) break;
  }
  return value === name ? null : { after: value, rules };
}

/** Looks like an address slug, not a name: one token with a digit or hyphen, equal to the key. */
export function looksLikeSlug(name: string, companyKey: string): boolean {
  const trimmed = name.trim();
  return trimmed !== '' && trimmed === companyKey && !/\s/u.test(trimmed) && /[-\d]/u.test(trimmed);
}

export interface NameVote {
  readonly name: string;
  readonly count: number;
}

export type SlugOutcome =
  | { readonly kind: 'agree'; readonly name: string; readonly samples: number }
  | { readonly kind: 'single'; readonly name: string }
  | { readonly kind: 'conflict'; readonly name: string; readonly alternatives: readonly string[] }
  | { readonly kind: 'none' };

const fold = (value: string): string =>
  value.toLocaleLowerCase('ru').replace(/[^\p{L}\p{N}]+/gu, '');
export const SLUG_AGREE_MIN_SAMPLES = 2;

/** Names the company's own vacancies carry. All the same (≥2 samples) → safe; otherwise a proposal. */
export function nameFromVotes(votes: readonly NameVote[], companyKey: string): SlugOutcome {
  const cleaned = new Map<string, { name: string; count: number }>();
  for (const vote of votes) {
    const name = (safeClean(vote.name)?.after ?? vote.name).trim();
    if (letters(name) < MIN_LETTERS || looksLikeSlug(name, companyKey)) continue;
    const key = fold(name);
    if (key === '') continue;
    const seen = cleaned.get(key);
    cleaned.set(key, { name: seen?.name ?? name, count: (seen?.count ?? 0) + vote.count });
  }
  const ranked = [...cleaned.values()].sort((a, b) => b.count - a.count);
  const top = ranked[0];
  if (!top) return { kind: 'none' };
  if (ranked.length > 1)
    return { kind: 'conflict', name: top.name, alternatives: ranked.slice(1).map((r) => r.name) };
  return top.count >= SLUG_AGREE_MIN_SAMPLES
    ? { kind: 'agree', name: top.name, samples: top.count }
    : { kind: 'single', name: top.name };
}
