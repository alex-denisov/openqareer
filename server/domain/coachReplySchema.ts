import { COACH_TURN_JSON_SCHEMA, type CoachTurnInput } from './coach';

/** Ход делится на ответ консультанта (`reply`) и фоновый разбор эксперта и стратега (`analysis`). */
export type CoachTurnSplit = 'reply' | 'analysis';

/** Поля стратега: консультанту в ответе они не нужны, промпт велит вернуть `null` и `[]` (B-H2). */
const STRATEGIST_FIELDS = ['careerTrack', 'actionProposals'] as const;
type StrategistField = (typeof STRATEGIST_FIELDS)[number];
type FullProperties = typeof COACH_TURN_JSON_SCHEMA.properties;

const without = <T extends object>(source: T, omit: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries(source).filter(([key]) => !omit.includes(key)));

/**
 * Короткая схема ответа консультанта: полная схема без `careerTrack` и `actionProposals`
 * (около 70 % её размера). Свойства — те же объекты, что в полной схеме, поэтому правка
 * поля в одном месте не расходится. Отсутствующие поля разбор подставляет сам:
 * `careerTrack = null`, `actionProposals = []` (`coachProviderTurnResultSchema`).
 */
export const COACH_REPLY_JSON_SCHEMA = {
  type: 'object',
  properties: without(COACH_TURN_JSON_SCHEMA.properties, STRATEGIST_FIELDS) as Omit<
    FullProperties,
    StrategistField
  >,
  required: COACH_TURN_JSON_SCHEMA.required.filter(
    (key) => !(STRATEGIST_FIELDS as readonly string[]).includes(key),
  ),
  additionalProperties: false,
} as const;

export interface CoachOutputSchema {
  readonly name: string;
  readonly schema: Record<string, unknown>;
}

const FULL: CoachOutputSchema = { name: 'career_coach_turn', schema: COACH_TURN_JSON_SCHEMA };
const REPLY: CoachOutputSchema = { name: 'career_coach_reply', schema: COACH_REPLY_JSON_SCHEMA };

/**
 * Схема ответа хода. Короткая — только ответу консультанта в разделённом ходе (`split: 'reply'`),
 * где он отвечает сразу, а предложения и трек пишут эксперт и стратег фоном. Сводка беседы и
 * структурные шаги, как и все остальные роли, остаются на полной схеме.
 */
export function coachOutputSchemaFor(
  input: Pick<CoachTurnInput, 'activeRole' | 'internalPurpose'>,
  options: { readonly split?: CoachTurnSplit } | undefined,
  replySchemaEnabled: boolean = coachReplySchemaEnabled(),
): CoachOutputSchema {
  const consultant = (input.activeRole ?? 'career_consultant') === 'career_consultant';
  const reply = consultant && !input.internalPurpose && options?.split === 'reply';
  return reply && replySchemaEnabled ? REPLY : FULL;
}

/**
 * `OPENQAREER_COACH_REPLY_SCHEMA` (`on`, `1`, `true`) включает короткую схему ответа консультанта. Выключено по
 * умолчанию, пока эвалы (B-H8) не показали, что качество ответа при ней не хуже.
 */
export function coachReplySchemaEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return ['on', '1', 'true'].includes(
    env.OPENQAREER_COACH_REPLY_SCHEMA?.trim().toLowerCase() ?? '',
  );
}
