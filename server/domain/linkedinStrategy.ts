import { z } from 'zod';
import {
  MAX_AUDIENCE,
  MAX_SAMPLE_TEXT,
  MAX_SAMPLE_TITLE,
  MAX_STRATEGY_TOPICS,
  MAX_TOPIC_LENGTH,
  MAX_VOICE_SAMPLES,
  MIN_STRATEGY_TOPICS,
  STRATEGY_FREQUENCIES,
  STRATEGY_SAMPLE_KINDS,
  type LinkedinStrategy,
} from '../../shared/linkedinStrategy';

const sampleSchema = z
  .object({
    title: z.string().trim().min(1).max(MAX_SAMPLE_TITLE),
    kind: z.enum(STRATEGY_SAMPLE_KINDS),
    text: z.string().trim().min(1).max(MAX_SAMPLE_TEXT),
  })
  .strict();

/** Тело сохранения: тем от 3 до 5, без повторов; частота — только из двух значений. */
export const strategySchema = z
  .object({
    voiceSamples: z.array(sampleSchema).max(MAX_VOICE_SAMPLES),
    audience: z.string().trim().max(MAX_AUDIENCE),
    topics: z
      .array(z.string().trim().min(1).max(MAX_TOPIC_LENGTH))
      .min(MIN_STRATEGY_TOPICS)
      .max(MAX_STRATEGY_TOPICS),
    frequency: z.enum(STRATEGY_FREQUENCIES),
  })
  .strict()
  .refine(
    (value) =>
      new Set(value.topics.map((topic) => topic.toLowerCase())).size === value.topics.length,
    {
      message: 'duplicate_topics',
      path: ['topics'],
    },
  );

/** Что видит модель: голос как данные, аудитория и темы; всё усечено, пустое опущено. */
export function strategyForWriter(strategy: LinkedinStrategy | null) {
  if (!strategy) return undefined;
  const voice = strategy.voiceSamples.map((sample) => sample.text.slice(0, 700));
  const audience = strategy.audience.trim();
  if (!voice.length && !audience && !strategy.topics.length) return undefined;
  return { voiceSamples: voice, audience, topics: [...strategy.topics] };
}

/** Часть системной инструкции: голос, аудитория и тема. Сами тексты уходят во вход как данные. */
export function strategyInstruction(
  strategy:
    | {
        readonly voiceSamples: readonly string[];
        readonly audience: string;
        readonly topics: readonly string[];
      }
    | undefined,
): string {
  if (!strategy) return '';
  const parts: string[] = [];
  if (strategy.voiceSamples.length)
    parts.push(
      'Пиши в голосе кандидата: тон, длину фраз и словарь бери из voiceSamples, но не копируй их предложения и не переноси из них факты.',
    );
  if (strategy.audience) parts.push('Пиши для аудитории из поля audience.');
  if (strategy.topics.length)
    parts.push('Тема поста — поле topic; темы стратегии (topics) задают рамку, не выходи за неё.');
  return parts.join(' ');
}
