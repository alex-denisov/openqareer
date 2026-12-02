import type { CoachTurnInput } from '../../server/domain/coach';

export type EvalScenario = 'intro-role' | 'resume-edit' | 'vacancy' | 'letter' | 'recall-pivot';
export type ConsultantRole = 'career_consultant' | 'career_strategist' | 'career_expert';
export type ProposalKind =
  'resume.draft' | 'resume.revise' | 'career.role.add' | 'vacancies.search' | 'cover_letter.draft';

/** Ответ консультанта в записи: короткая форма, из неё собирается полный `CoachTurnResult`. */
export interface RecordedReply {
  readonly message: string;
  readonly nextQuestion?: string | null;
  readonly proposals?: readonly ProposalKind[];
  /** Ход, на котором провайдер вернул невалидный JSON (`provider_output_invalid`). */
  readonly invalid?: boolean;
  readonly usage?: { readonly input: number; readonly output: number; readonly costUsd: number };
}

/** Ожидаемые признаки хода: не точный текст, а проверяемые свойства. */
export interface TurnExpect {
  /** Каждая группа — варианты написания одного факта; ответ обязан упомянуть каждую группу. */
  readonly usesFacts?: readonly (readonly string[])[];
  /** `evicted`: источник факта вытеснен из окна в 30 сообщений, остаётся сводка и список фактов. */
  readonly factSource?: 'recent' | 'evicted';
  readonly proposal?: 'required' | 'forbidden';
  /** Допустимые виды предложения, когда оно нужно. */
  readonly proposalKinds?: readonly ProposalKind[];
  /** Ход достигает результата сценария (правка применена, роль определена, письмо согласовано). */
  readonly goal?: boolean;
}

export interface TurnSpec {
  readonly user: string;
  readonly reply: RecordedReply;
  readonly expect: TurnExpect;
}

export interface ConversationSpec {
  readonly id: string;
  readonly scenario: EvalScenario;
  readonly title: string;
  readonly role: ConsultantRole;
  readonly phase: CoachTurnInput['phase'];
  readonly language: 'ru' | 'en';
  readonly facts: readonly { readonly ref: string; readonly statement: string }[];
  /** Сообщения до сценария (давняя часть беседы). */
  readonly earlier?: readonly (readonly ['user' | 'assistant', string])[];
  /** Сколько нейтральных реплик вставить после `earlier`, чтобы вытеснить его из окна. */
  readonly filler?: number;
  /** Сводка закрытой части беседы: так вытесненный факт доходит до модели. */
  readonly summary?: string;
  readonly rejectedProposals?: readonly string[];
  readonly stageContext?: string;
  readonly turns: readonly TurnSpec[];
}

export interface TurnScore {
  readonly validJson: boolean;
  readonly errorCode: string | null;
  readonly factsExpected: number;
  readonly factsUsed: number;
  readonly evictedExpected: boolean;
  readonly evictedUsed: boolean;
  readonly proposalExpected: 'required' | 'forbidden' | 'none';
  readonly proposalPresent: boolean;
  readonly proposalKindOk: boolean;
  readonly goalTurn: boolean;
  readonly goalMet: boolean;
  readonly techWords: readonly string[];
  readonly languageOk: boolean;
  readonly oneQuestion: boolean;
  readonly shortEnough: boolean;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly latencyMs: number;
}

export interface ConversationRun {
  readonly id: string;
  readonly scenario: EvalScenario;
  readonly turns: readonly TurnScore[];
  readonly judge?: JudgeScores | null;
  /** Реплики беседы как они прошли в прогоне; нужны судье. */
  readonly transcript?: readonly {
    readonly role: 'user' | 'assistant';
    readonly content: string;
  }[];
}

export interface JudgeScores {
  readonly scores: Readonly<Record<string, number>>;
  readonly mean: number;
  readonly costUsd: number;
}

/** Метрики одного повтора; все доли в [0, 1], кроме помеченных. */
export interface MetricSet {
  readonly validJsonRate: number;
  readonly turnsToUseful: number;
  readonly evictedFactUseRate: number;
  readonly neededProposalRate: number;
  readonly extraProposalRate: number;
  readonly factUseRate: number;
  readonly techWordRate: number;
  readonly languageOkRate: number;
  readonly ruleComplianceRate: number;
  readonly inputTokensPerTurn: number;
  readonly outputTokensPerTurn: number;
  readonly costPerDialogUsd: number;
  readonly judgeMean: number | null;
}

export type MetricName = keyof MetricSet;

export interface EvalReport {
  readonly label: string;
  readonly mode: 'recorded' | 'live';
  readonly model: string | null;
  readonly startedAt: string;
  readonly repeats: number;
  readonly totalCostUsd: number;
  readonly conversationCount: number;
  readonly perRepeat: readonly MetricSet[];
  readonly mean: MetricSet;
  readonly stdDev: Readonly<Record<MetricName, number>>;
  readonly conversations: readonly ConversationRun[];
}
