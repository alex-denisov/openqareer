/**
 * B820: стратегия ИИ-постов LinkedIn — голос по своим текстам, аудитория, темы и частота.
 * Частота только «раз в 2 недели» или «раз в неделю»: прод не пускает больше 1 поста в неделю.
 */
export const STRATEGY_FREQUENCIES = ['biweekly', 'weekly'] as const;
export type StrategyFrequency = (typeof STRATEGY_FREQUENCIES)[number];

export const STRATEGY_FREQUENCY_LABELS: Readonly<Record<StrategyFrequency, string>> = {
  biweekly: 'Раз в 2 недели',
  weekly: 'Раз в неделю',
};

export const STRATEGY_SAMPLE_KINDS = ['post', 'letter', 'comment'] as const;
export type StrategySampleKind = (typeof STRATEGY_SAMPLE_KINDS)[number];
export const STRATEGY_SAMPLE_KIND_LABELS: Readonly<Record<StrategySampleKind, string>> = {
  post: 'пост',
  letter: 'письмо',
  comment: 'комментарий',
};

export const MAX_VOICE_SAMPLES = 3;
export const MIN_STRATEGY_TOPICS = 3;
export const MAX_STRATEGY_TOPICS = 5;
export const MAX_SAMPLE_TITLE = 100;
export const MAX_SAMPLE_TEXT = 1500;
export const MAX_AUDIENCE = 200;
export const MAX_TOPIC_LENGTH = 80;

export interface VoiceSample {
  readonly title: string;
  readonly kind: StrategySampleKind;
  readonly text: string;
}

export interface LinkedinStrategy {
  readonly voiceSamples: readonly VoiceSample[];
  readonly audience: string;
  readonly topics: readonly string[];
  readonly frequency: StrategyFrequency;
}

export const EMPTY_STRATEGY: LinkedinStrategy = {
  voiceSamples: [],
  audience: '',
  topics: [],
  frequency: 'biweekly',
};
