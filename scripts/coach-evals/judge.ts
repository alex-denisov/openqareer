import { EVAL_CONFIG } from './config';
import type { ConversationRun, JudgeScores } from './types';

export interface JudgeCompletion {
  readonly text: string;
  readonly costUsd: number;
}

/** Один дешёвый вызов судьи; живая реализация — в `liveClients.ts`, в тестах — заглушка. */
export interface JudgeClient {
  complete(system: string, user: string): Promise<JudgeCompletion>;
}

const { min, max } = EVAL_CONFIG.judgeScale;

export function judgeSystemPrompt(): string {
  const criteria = EVAL_CONFIG.judgeCriteria.map((item) => `- ${item.id}: ${item.text}`).join('\n');
  return [
    'Ты оцениваешь ответы карьерного консультанта в беседе с кандидатом.',
    `По каждому критерию поставь целое число от ${min} до ${max}.`,
    'Критерии:',
    criteria,
    'Верни только JSON вида {"scores":{"<id критерия>": число}} без пояснений.',
  ].join('\n');
}

export function judgeUserPrompt(run: ConversationRun): string {
  const lines = (run.transcript ?? []).map(
    (message) => `${message.role === 'user' ? 'Кандидат' : 'Консультант'}: ${message.content}`,
  );
  return lines.join('\n');
}

/** Разбор ответа судьи; всё, что не по контракту, отбрасывается, а не додумывается. */
export function parseJudgeScores(text: string): Record<string, number> | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const raw = (parsed as { scores?: unknown } | null)?.scores;
  if (!raw || typeof raw !== 'object') return null;
  const scores: Record<string, number> = {};
  for (const criterion of EVAL_CONFIG.judgeCriteria) {
    const value = (raw as Record<string, unknown>)[criterion.id];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
      return null;
    scores[criterion.id] = value;
  }
  return scores;
}

export async function judgeConversation(
  client: JudgeClient,
  run: ConversationRun,
): Promise<JudgeScores | null> {
  const completion = await client.complete(judgeSystemPrompt(), judgeUserPrompt(run));
  const scores = parseJudgeScores(completion.text);
  if (!scores) return null;
  const values = Object.values(scores);
  return {
    scores,
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    costUsd: completion.costUsd,
  };
}
