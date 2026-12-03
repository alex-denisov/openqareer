import type { ProviderId } from './modelRegistry';

/**
 * Флаг B-H1: схема ответа консультанта идёт в запросе один раз — как `response_format`, а не
 * ещё и текстом во входе (7 КБ, около 1,8 тыс. токенов на каждый вызов).
 *
 * `OPENQAREER_COACH_SCHEMA_ONCE`: не задан или `off` (также `0`, `false`) — выключено, схема во
 * входе как прежде; `on` (также `1`, `true`) — для всех провайдеров, что шлют схему; список через запятую (`openai,gemini`) — только
 * названные. Выключено по умолчанию: названные модели OpenRouter идут без `require_parameters`
 * и могут попасть на хост, который игнорирует `response_format`; включать только после живой
 * пробы по каждой ступени цепочки. Провайдеров без схемы (json_object, Anthropic) флаг не трогает.
 */
export function coachSchemaOnceEnabled(
  provider: ProviderId,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const raw = env.OPENQAREER_COACH_SCHEMA_ONCE?.trim().toLowerCase();
  if (!raw || ['off', '0', 'false'].includes(raw)) return false;
  if (['on', '1', 'true'].includes(raw)) return true;
  return raw
    .split(',')
    .map((name) => name.trim())
    .includes(provider);
}
