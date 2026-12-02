import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import OpenAI from 'openai';
import { buildCoachProvider } from '../../server/providers/coachProviderFactory';
import type { CoachProvider } from '../../server/providers/coachProvider';
import type { JudgeClient } from './judge';

const KEY_NAME = 'OPENQAREER_OPENROUTER_API_KEY';
const ENV_FILE = path.join(homedir(), '.openqareer', 'openqareer.env');

/** Ключ из окружения или локального файла. Значение нигде не печатается. */
export function readOpenRouterKey(): string {
  const fromEnv = process.env[KEY_NAME];
  if (fromEnv) return fromEnv;
  let content = '';
  try {
    content = readFileSync(ENV_FILE, 'utf8');
  } catch {
    throw new Error(`${KEY_NAME} не задан и ${ENV_FILE} не читается`);
  }
  for (const line of content.split('\n')) {
    const match = /^(?:export\s+)?([A-Z0-9_]+)=(.*)$/u.exec(line.trim());
    if (match?.[1] === KEY_NAME && match[2]) return match[2].replace(/^['"]|['"]$/gu, '');
  }
  throw new Error(`${KEY_NAME} не найден в ${ENV_FILE}`);
}

export function buildLiveProvider(model: string): CoachProvider {
  return buildCoachProvider({ provider: 'openrouter', apiKey: readOpenRouterKey(), model });
}

export function buildLiveJudge(model: string): JudgeClient {
  const client = new OpenAI({
    apiKey: readOpenRouterKey(),
    baseURL: 'https://openrouter.ai/api/v1',
    defaultHeaders: { 'HTTP-Referer': 'https://openqareer.com', 'X-Title': 'OpenQareer evals' },
  });
  return {
    async complete(system, user) {
      const response = await client.chat.completions.create({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        max_completion_tokens: 400,
        ...({ usage: { include: true } } as object),
      });
      const usage = response.usage as { cost?: number } | undefined;
      return { text: response.choices[0]?.message.content ?? '', costUsd: usage?.cost ?? 0 };
    },
  };
}
