import { coachProviderTurnResultSchema, type CoachTurnInput } from '../../server/domain/coach';
import {
  CoachProviderError,
  type CoachProvider,
  type CoachProviderResult,
} from '../../server/providers/coachProvider';
import type { ConversationSpec, RecordedReply } from './types';

const PROPOSAL_DATE = '2026-12-31';

function proposalFor(
  kind: NonNullable<RecordedReply['proposals']>[number],
  ref: string,
  text: string,
) {
  const base = {
    kind,
    objective: text.slice(0, 200),
    evidenceRefs: [ref],
    acceptanceCriteria: ['Кандидат подтвердил формулировку'],
    expectedSignal: 'Кандидат принимает предложение',
    measureAfter: PROPOSAL_DATE,
    risk: 'candidate_data_write' as const,
  };
  if (kind === 'resume.revise') {
    return {
      ...base,
      resumeRevision: {
        section: 'headline' as const,
        experienceId: null,
        memoryId: null,
        proposedText: text.slice(0, 200),
      },
    };
  }
  if (kind === 'career.role.add') {
    return {
      ...base,
      careerChange: {
        roleTitle: 'Роль из беседы',
        locations: null,
        salaryFloorRubles: null,
        formats: null,
        relocation: null,
        stopCompanies: null,
      },
    };
  }
  return base;
}

/** Полный `CoachTurnResult` из короткой записи; проходит `coachProviderTurnResultSchema`. */
export function expandReply(spec: ConversationSpec, input: CoachTurnInput, reply: RecordedReply) {
  const ref = spec.facts[0]?.ref ?? 'memory:none';
  return coachProviderTurnResultSchema.parse({
    message: reply.message,
    phase: input.phase,
    memoryCandidates: [],
    nextQuestion: reply.nextQuestion ?? null,
    completeness: { known: [], unknown: [] },
    safety: { needsHuman: false, reason: null },
    careerTrack: null,
    actionProposals: (reply.proposals ?? []).map((kind) => proposalFor(kind, ref, reply.message)),
  });
}

const DEFAULT_USAGE = { input: 9_000, output: 350, costUsd: 0.004 };

/** Провайдер, который проигрывает записанные ответы базы; вызовов в сеть нет. */
export class RecordedCoachProvider implements CoachProvider {
  private turnIndex = 0;

  constructor(private readonly spec: ConversationSpec) {}

  async createTurn(input: CoachTurnInput): Promise<CoachProviderResult> {
    const turn = this.spec.turns[this.turnIndex];
    this.turnIndex += 1;
    if (!turn) throw new Error(`recording for ${this.spec.id} has no turn ${this.turnIndex}`);
    if (turn.reply.invalid) {
      throw new CoachProviderError('provider_output_invalid', 502, true, 'response_json_invalid');
    }
    const usage = turn.reply.usage ?? DEFAULT_USAGE;
    return {
      result: expandReply(this.spec, input, turn.reply),
      provider: 'openrouter',
      model: 'recorded',
      responseId: `recorded-${this.spec.id}-${this.turnIndex}`,
      usage: {
        inputTokens: usage.input,
        outputTokens: usage.output,
        totalTokens: usage.input + usage.output,
        costUsd: usage.costUsd,
      },
    };
  }
}
