import { normalizeCompanyName } from '../../domain/company';

/**
 * B817 stage 1: cheap, deterministic signs that a directory name needs a look.
 * They only mark; nothing is renamed here (stage 3).
 */
export type SuspiciousReason = 'slug' | 'leading_mark' | 'outer_quotes' | 'careers_tail';

const CAREERS_TAIL = /\s+(careers?|jobs?|вакансии|карьера)\s*$/i;
const LEGAL_TAIL = /\b(inc|llc|ltd|gmbh|ag|corp|co|plc|sa|ооо|ао|пао|зао)\.?$/i;
const OUTER_QUOTES = /^["'«“„].*["'»”]$/s;
const LEADING_MARK = /^[^\p{L}\p{N}]/u;

export function suspiciousNameReasons(name: string, companyKey: string): SuspiciousReason[] {
  const trimmed = name.trim();
  const reasons: SuspiciousReason[] = [];
  if (
    trimmed.length > 0 &&
    trimmed === companyKey &&
    !/\s/.test(trimmed) &&
    /[-\d]/.test(trimmed)
  ) {
    reasons.push('slug');
  }
  if (LEADING_MARK.test(trimmed)) reasons.push('leading_mark');
  if (OUTER_QUOTES.test(trimmed)) reasons.push('outer_quotes');
  if (CAREERS_TAIL.test(trimmed)) reasons.push('careers_tail');
  return reasons;
}

/** Normalised name for "possible duplicate": case, punctuation, Careers and legal tails removed. */
export function duplicateKeyOf(name: string): string {
  const stripped = name.replace(/,/g, ' ').replace(CAREERS_TAIL, '').trim().replace(/\.+$/, '');
  const withoutLegal = stripped.replace(LEGAL_TAIL, '').trim();
  return normalizeCompanyName(withoutLegal || stripped);
}
