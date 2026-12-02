import type { ProviderId } from './modelRegistry';

/**
 * Флаг B-H1: схема ответа консультанта идёт в запросе один раз — как `response_format`, а не
 * ещё и текстом во входе (7 КБ, около 1,8 тыс. токенов на каждый вызов).
 *
 * `OPENQAREER_COACH_SCHEMA_ONCE`: не задан или `on` — для всех провайдеров, что шлют схему;
 * `off` — откат, схема во входе как прежде; список через запятую (`openai,gemini`) — только
 * названные провайдеры. Провайдеры без схемы (json_object, Anthropic) флаг не затрагивает.
 */
export function coachSchemaOnceEnabled(
  provider: ProviderId,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const raw = env.OPENQAREER_COACH_SCHEMA_ONCE?.trim().toLowerCase();
  if (!raw || raw === 'on') return true;
  if (raw === 'off') return false;
  return raw
    .split(',')
    .map((name) => name.trim())
    .includes(provider);
}
