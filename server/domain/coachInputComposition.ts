import { careerInstructionsForRole } from '../prompts/careerRolePrompts';
import type { CoachTurnInput } from './coach';
import { serializeCoachInput, type SerializeCoachInputOptions } from './coachInputSerialization';

/** Оценка сверху, как в бюджете входа: 4 байта на токен. Реальное число даёт `usage`. */
const BYTES_PER_TOKEN = 4;

/**
 * Ключи входа хода → блок журнала. Новый ключ сериализатора здесь обязан появиться:
 * неизвестный уходит в блок `unknown` и в `unknownKeys`, а тест на полном входе падает.
 */
const BLOCK_OF_KEY: Readonly<Record<string, string>> = {
  task: 'framing',
  dataClass: 'framing',
  locale: 'framing',
  activeRole: 'framing',
  internalPurpose: 'framing',
  outputContract: 'outputContract',
  stageContext: 'stageContext',
  resumeContext: 'resumeContext',
  careerContext: 'careerContext',
  knowledgeContext: 'knowledgeContext',
  earlierDialogSummary: 'dialogSummary',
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
  /** Ключи входа, которых нет в `BLOCK_OF_KEY`: их размер лежит в блоке `unknown`. */
  readonly unknownKeys: readonly string[];
}

const tokensOf = (bytes: number): number => Math.ceil(bytes / BYTES_PER_TOKEN);

/** Размеры блоков по ключам уже разобранного входа; `instructionBytes` — системная часть запроса. */
export function compositionOfSerializedInput(
  parsed: Readonly<Record<string, unknown>>,
  instructionBytes: number,
): CoachInputComposition {
  const bytes: Record<string, number> = { instructions: instructionBytes };
  const unknownKeys: string[] = [];
  for (const [key, value] of Object.entries(parsed)) {
    const known = BLOCK_OF_KEY[key];
    if (!known) unknownKeys.push(key);
    const block = known ?? 'unknown';
    const size = Buffer.byteLength(JSON.stringify(value), 'utf8') + key.length + 4;
    bytes[block] = (bytes[block] ?? 0) + size;
  }
  const blocks = Object.fromEntries(
    Object.entries(bytes).map(([block, size]) => [block, tokensOf(size)]),
  );
  return {
    blocks,
    estimatedTokens: Object.values(blocks).reduce((sum, tokens) => sum + tokens, 0),
    unknownKeys,
  };
}

/**
 * Состав входа хода по блокам (H0): только размеры, ни одной буквы хода. Считается по
 * тому же JSON, что уходит в модель, с теми же опциями сериализации, что у ответившей
 * ступени (схема во входе или нет, какая именно), поэтому сумма сходится с её запросом.
 */
export function coachInputComposition(
  input: CoachTurnInput,
  options: SerializeCoachInputOptions = {},
): CoachInputComposition {
  return compositionOfSerializedInput(
    JSON.parse(serializeCoachInput(input, options)) as Record<string, unknown>,
    Buffer.byteLength(careerInstructionsForRole(input.activeRole, input.internalPurpose), 'utf8'),
  );
}
