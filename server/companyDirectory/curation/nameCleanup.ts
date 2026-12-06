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
/** «Careers» (plural) after a space is a page label; every other tail word needs an explicit separator. */
const TAIL_CAREERS = /[\s\-–—|:,]+careers\s*$/iu;
const TAIL_AFTER_SEPARATOR =
  /(?:\s+[-–—]\s+|\s*[|:,]\s*)(?:careers?|jobs?|vacancies|вакансии|карьера)\s*$/iu;
/** The old, wide tail: it also cuts «Find My New Job» and «Городские Вакансии», so it only proposes. */
const TAIL_WIDE = /[\s\-–—|:,]+(?:careers?|jobs?|vacancies|вакансии|карьера)\s*$/iu;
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
/** A cleaned name this short can be another company once the noise is gone («FIS», «TD»). */
export const SHORT_NAME_LETTERS = 3;
const MARKER_WORDS = new Set([
  'careers',
  'career',
  'jobs',
  'job',
  'vacancies',
  'вакансии',
  'карьера',
]);

const letters = (value: string): number => (value.match(/[\p{L}\p{N}]/gu) ?? []).length;

/** Quote marks come in whole pairs: «» and “” by count, straight marks by even count. */
function quotesBalanced(value: string): boolean {
  const count = (ch: string): number => value.split(ch).length - 1;
  return (
    count('«') === count('»') &&
    (count('“') + count('”') + count('„')) % 2 === 0 &&
    count('"') % 2 === 0 &&
    count("'") % 2 === 0 &&
    count('`') % 2 === 0
  );
}

const STRAIGHT_QUOTES = ['"', "'", '`'] as const;
const oddCount = (value: string, ch: string): boolean => (value.split(ch).length - 1) % 2 === 1;

/** A lone straight quote at the very start or end can only be left-over noise. */
function hasEdgeStray(value: string): boolean {
  return STRAIGHT_QUOTES.some(
    (ch) => oddCount(value, ch) && (value.startsWith(ch) || value.endsWith(ch)),
  );
}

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

interface CleanRun {
  readonly after: string;
  readonly rules: readonly CleanupRule[];
}

/**
 * Strict: every step must leave the name whole (≥2 letters, quote pairs not broken).
 * Loose: the wide tail and broken pairs are allowed, to show what a proposal would do.
 */
function runClean(name: string, loose: boolean): CleanRun {
  let value = name;
  const rules: CleanupRule[] = [];
  const apply = (rule: CleanupRule, next: string | null): void => {
    if (next === null || next === value || letters(next) < MIN_LETTERS) return;
    if (
      !loose &&
      !quotesBalanced(next) &&
      (quotesBalanced(value) || hasEdgeStray(next) || oddCount(next, '"'))
    )
      return;
    value = next;
    if (!rules.includes(rule)) rules.push(rule);
  };
  apply('invisible', stripInvisible(value));
  const tail = (v: string): string =>
    loose
      ? v.replace(TAIL_WIDE, '').trim()
      : v.replace(TAIL_AFTER_SEPARATOR, '').replace(TAIL_CAREERS, '').trim();
  // Quotes, mark and tail wrap each other («.Name Careers»): repeat until nothing moves.
  // Every step shortens the name, so the loop ends.
  for (let pass = 0; pass < name.length + 1; pass += 1) {
    const before = value;
    apply('outer_quotes', stripOuterQuotes(value));
    apply('careers_tail', tail(value));
    apply('leading_mark', value.replace(LEADING_MARK, '').trim());
    if (value === before) break;
  }
  return { after: value, rules };
}

/** `null` when the name needs nothing. Idempotent: a cleaned name cleans to `null`. */
export function safeClean(name: string): SafeClean | null {
  const run = runClean(name, false);
  return run.after === name ? null : run;
}

export type HeldReason = 'tail' | 'quotes';

/**
 * Drops a straight quote with no partner: one left at an edge, or one the clean-up itself
 * orphaned (the name's quotes were whole before). An apostrophe inside «McDonald's» stays.
 */
function dropStrayQuotes(value: string, original: string): string {
  let next = value;
  for (const ch of STRAIGHT_QUOTES) {
    if (!oddCount(next, ch)) continue;
    const edge = next.startsWith(ch) || next.endsWith(ch);
    if (edge || ch === '"' || !oddCount(original, ch)) next = next.split(ch).join('');
  }
  return next.replace(/\s+/gu, ' ').trim();
}

/** What the clean-up refuses to do by itself but can offer: the wide tail, a broken quote pair. */
export function heldClean(name: string): { after: string; reason: HeldReason } | null {
  const strict = runClean(name, false).after;
  const loose = runClean(name, true).after;
  if (loose === strict) return null;
  const wideTail = strict.replace(TAIL_WIDE, '').trim() !== strict.trim();
  const after = quotesBalanced(loose) ? loose : dropStrayQuotes(loose, name);
  if (after === name || letters(after) < MIN_LETTERS) return null;
  return { after, reason: wideTail ? 'tail' : 'quotes' };
}

/** A cleaned result that may well be another company: very short, or just a marker word. */
export function isShortResult(after: string): boolean {
  return letters(after) <= SHORT_NAME_LETTERS || MARKER_WORDS.has(after.trim().toLowerCase());
}

const LEGAL_SUFFIX =
  /[\s,]+(?:inc|llc|ltd|limited|gmbh|ag|corp|corporation|co|plc|sa|bv|nv|oy|ab|d\.o\.o|s\.r\.o|ооо|ао|пао|зао|оао)\.?$/iu;

/** The same name without its legal form, or `null`. Never applied by itself: «Apple Inc» may differ from «Apple». */
export function withoutLegalSuffix(name: string): string | null {
  const next = name
    .replace(LEGAL_SUFFIX, '')
    .replace(/[\s,]+$/u, '')
    .trim();
  return next !== name && letters(next) >= MIN_LETTERS ? next : null;
}

/** «orion global solutions» → «Orion Global Solutions»; a name with any capital is left as it is. */
export function isAllLowercase(name: string): boolean {
  return name === name.toLocaleLowerCase('ru') && name !== name.toLocaleUpperCase('ru');
}

export function titleCase(name: string): string {
  return name.replace(
    /(^|[\s\-(«"])(\p{Ll})/gu,
    (_m, lead: string, ch: string) => lead + ch.toLocaleUpperCase('ru'),
  );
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

/** Placeholders sources put where a company name belongs: never a name. */
const PLACEHOLDER_NAMES: ReadonlySet<string> = new Set([
  'unavailable',
  'unknown',
  'undefined',
  'null',
  'none',
  'n/a',
  'na',
  'confidential',
  'anonymous',
  'company',
  'employer',
  'not specified',
  'not available',
  'test',
]);
export const isPlaceholderName = (name: string): boolean =>
  PLACEHOLDER_NAMES.has(name.trim().toLowerCase());

/** Names the company's own vacancies carry. All the same (≥2 samples) → safe; otherwise a proposal. */
export function nameFromVotes(votes: readonly NameVote[], companyKey: string): SlugOutcome {
  const cleaned = new Map<string, { name: string; count: number }>();
  for (const vote of votes) {
    const name = (safeClean(vote.name)?.after ?? vote.name).trim();
    if (letters(name) < MIN_LETTERS || looksLikeSlug(name, companyKey) || isPlaceholderName(name))
      continue;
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
