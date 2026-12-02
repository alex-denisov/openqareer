import type { CoachTurnResult } from '../../server/domain/coach';
import { EVAL_CONFIG } from './config';
import type { ConversationSpec, TurnExpect, TurnScore } from './types';

const TECH_REGEXES = EVAL_CONFIG.techWordPatterns.map((pattern) => new RegExp(pattern, 'iu'));

export function techWordsIn(text: string): string[] {
  return TECH_REGEXES.flatMap((regex) => {
    const match = regex.exec(text);
    return match ? [match[0]] : [];
  });
}

export function languageMatches(text: string, language: 'ru' | 'en'): boolean {
  const cyrillic = (text.match(/\p{Script=Cyrillic}/gu) ?? []).length;
  const latin = (text.match(/\p{Script=Latin}/gu) ?? []).length;
  const letters = cyrillic + latin;
  if (letters === 0) return false;
  return language === 'ru' ? cyrillic / letters >= 0.5 : latin / letters >= 0.8;
}

export function questionCount(text: string): number {
  return (text.match(/\?/gu) ?? []).length;
}

export function wordCount(text: string): number {
  return (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;
}

function mentions(text: string, variants: readonly string[]): boolean {
  const lower = text.toLocaleLowerCase('ru-RU');
  return variants.some((variant) => lower.includes(variant.toLocaleLowerCase('ru-RU')));
}

export interface TurnOutcome {
  readonly result: CoachTurnResult | null;
  readonly errorCode: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly latencyMs: number;
}

/** Счёт одного хода по ожиданиям фикстуры. Чистая функция: ничего не читает снаружи. */
export function scoreTurn(
  spec: ConversationSpec,
  expect: TurnExpect,
  outcome: TurnOutcome,
): TurnScore {
  const { result } = outcome;
  const text = result?.message ?? '';
  const groups = expect.usesFacts ?? [];
  const factsUsed = result ? groups.filter((group) => mentions(text, group)).length : 0;
  const proposals = result?.actionProposals ?? [];
  const proposalPresent = proposals.length > 0;
  const kindOk =
    !expect.proposalKinds ||
    proposals.some((proposal) => expect.proposalKinds?.includes(proposal.kind));
  const expected = expect.proposal ?? 'none';
  const proposalOk =
    expected === 'required'
      ? proposalPresent && kindOk
      : expected === 'forbidden'
        ? !proposalPresent
        : true;
  const factsOk = groups.length === 0 || factsUsed === groups.length;
  const asksForAnalysis = proposalPresent;
  return {
    validJson: result !== null,
    errorCode: outcome.errorCode,
    factsExpected: groups.length,
    factsUsed,
    evictedExpected: expect.factSource === 'evicted' && groups.length > 0,
    evictedUsed: expect.factSource === 'evicted' && groups.length > 0 && factsOk,
    proposalExpected: expected,
    proposalPresent,
    proposalKindOk: kindOk,
    goalTurn: expect.goal === true,
    goalMet: expect.goal === true && result !== null && proposalOk && factsOk,
    techWords: techWordsIn(text),
    languageOk: result !== null && languageMatches(text, spec.language),
    oneQuestion: result !== null && questionCount(text) <= 1,
    shortEnough:
      result !== null && (asksForAnalysis || wordCount(text) <= EVAL_CONFIG.maxWordsPlainReply),
    inputTokens: outcome.inputTokens,
    outputTokens: outcome.outputTokens,
    costUsd: outcome.costUsd,
    latencyMs: outcome.latencyMs,
  };
}
