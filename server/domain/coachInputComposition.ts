import { careerInstructionsForRole } from '../prompts/careerRolePrompts';
import type { CoachTurnInput } from './coach';
import { serializeCoachInput } from './coachInputSerialization';

/** Оценка сверху, как в бюджете входа: 4 байта на токен. Реальное число даёт `usage`. */
const BYTES_PER_TOKEN = 4;

/** Ключи входа хода → блок журнала. Всё, чего здесь нет, идёт в `framing`. */
const BLOCK_OF_KEY: Readonly<Record<string, string>> = {
  outputContract: 'outputContract',
  stageContext: 'stageContext',
  resumeContext: 'resumeContext',
  careerContext: 'careerContext',
  knowledgeContext: 'knowledgeContext',
  rejectedProposals: 'turnTail',
  priorRoleContributions: 'turnTail',
  marketObservations: 'turnTail',
  pastMessageMatches: 'turnTail',
  correctionCards: 'turnTail',
  resumeEditCard: 'turnTail',
  phase: 'turnTail',
  conversation: 'conversation',
};

export interface CoachInputComposition {
  /** Оценка токенов каждого блока входа; блока, которого в ходе нет, в словаре нет. */
  readonly blocks: Readonly<Record<string, number>>;
  readonly estimatedTokens: number;
}

const tokensOf = (bytes: number): number => Math.ceil(bytes / BYTES_PER_TOKEN);

/**
 * Состав входа хода по блокам (H0): только размеры, ни одной буквы хода. Считается по
 * тому же JSON, что уходит в модель, поэтому сумма блоков сходится с оценкой бюджета.
 */
export function coachInputComposition(input: CoachTurnInput): CoachInputComposition {
  const parsed = JSON.parse(serializeCoachInput(input)) as Record<string, unknown>;
  const bytes: Record<string, number> = {
    instructions: Buffer.byteLength(
      careerInstructionsForRole(input.activeRole, input.internalPurpose),
      'utf8',
    ),
  };
  for (const [key, value] of Object.entries(parsed)) {
    const block = BLOCK_OF_KEY[key] ?? 'framing';
    const size = Buffer.byteLength(JSON.stringify(value), 'utf8') + key.length + 4;
    bytes[block] = (bytes[block] ?? 0) + size;
  }
  const blocks = Object.fromEntries(
    Object.entries(bytes).map(([block, size]) => [block, tokensOf(size)]),
  );
  return {
    blocks,
    estimatedTokens: Object.values(blocks).reduce((sum, tokens) => sum + tokens, 0),
  };
}
