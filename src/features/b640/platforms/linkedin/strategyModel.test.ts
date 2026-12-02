import { describe, expect, it } from 'vitest';
import { addTopic, postTopicGroups, removeAt, strategyProblem } from './strategyModel';

describe('strategyModel', () => {
  it('тем не больше пяти и без повторов', () => {
    let topics: readonly string[] = [];
    for (const topic of ['А', 'Б', 'а', 'В', 'Г', 'Д', 'Е']) topics = addTopic(topics, topic);
    expect(topics).toEqual(['А', 'Б', 'В', 'Г', 'Д']);
    expect(addTopic(topics, '  ')).toBe(topics);
    expect(removeAt(topics, 0)).toEqual(['Б', 'В', 'Г', 'Д']);
  });
  it('сохранить можно от трёх тем', () => {
    const base = { voiceSamples: [], audience: '', frequency: 'weekly' as const };
    expect(strategyProblem({ ...base, topics: ['А', 'Б'] })).toContain('от 3 до 5');
    expect(strategyProblem({ ...base, topics: ['А', 'Б', 'В'] })).toBeNull();
  });
  it('темы профиля не повторяют темы стратегии', () => {
    const groups = postTopicGroups(
      ['Склад'],
      [
        { id: '1', title: 'склад' },
        { id: '2', title: 'Бюджет 140 млн' },
      ],
    );
    expect(groups.profile.map((topic) => topic.id)).toEqual(['2']);
  });
});
