import {
  MAX_STRATEGY_TOPICS,
  MAX_TOPIC_LENGTH,
  MIN_STRATEGY_TOPICS,
  type LinkedinStrategy,
} from '../../../../../shared/linkedinStrategy';

/** Тему можно добавить, пока их меньше пяти и такой ещё нет (без учёта регистра). */
export function addTopic(topics: readonly string[], raw: string): readonly string[] {
  const topic = raw.trim().slice(0, MAX_TOPIC_LENGTH);
  if (!topic || topics.length >= MAX_STRATEGY_TOPICS) return topics;
  if (topics.some((item) => item.toLowerCase() === topic.toLowerCase())) return topics;
  return [...topics, topic];
}

export const removeAt = <T>(items: readonly T[], index: number): readonly T[] =>
  items.filter((_, position) => position !== index);

/** Причина, по которой стратегию пока нельзя сохранить; `null` — можно. */
export function strategyProblem(strategy: LinkedinStrategy): string | null {
  if (strategy.topics.length < MIN_STRATEGY_TOPICS)
    return `Выберите от ${MIN_STRATEGY_TOPICS} до ${MAX_STRATEGY_TOPICS} тем`;
  return null;
}

/** Темы для нового поста: из стратегии, затем из профиля; повторы убраны. */
export function postTopicGroups(
  strategyTopics: readonly string[],
  profileTopics: readonly { readonly id: string; readonly title: string }[],
) {
  const own = new Set(strategyTopics.map((topic) => topic.toLowerCase()));
  return {
    profile: profileTopics.filter((topic) => !own.has(topic.title.toLowerCase())),
    strategy: strategyTopics,
  };
}
