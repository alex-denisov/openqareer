import { COACH_TURN_JSON_SCHEMA } from './coach';

/** Схемы ответа хода по имени, с которым они уходят провайдеру (`response_format`). */
export const COACH_OUTPUT_SCHEMAS: Readonly<Record<string, object>> = {
  career_coach_turn: COACH_TURN_JSON_SCHEMA,
};
