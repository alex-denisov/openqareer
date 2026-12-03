import { COACH_TURN_JSON_SCHEMA } from './coach';
import { COACH_REPLY_JSON_SCHEMA } from './coachReplySchema';

/** Схемы ответа хода по имени, с которым они уходят провайдеру (`response_format`). */
export const COACH_OUTPUT_SCHEMAS: Readonly<Record<string, object>> = {
  career_coach_turn: COACH_TURN_JSON_SCHEMA,
  career_coach_reply: COACH_REPLY_JSON_SCHEMA,
};
