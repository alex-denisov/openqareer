import { describe, expect, it } from 'vitest';
import type {
  RejectionRecommendation,
  RejectionReview,
} from '../../../../../shared/rejectionReview';
import { withMarks } from './stepMarks';

const step = (kind: RejectionRecommendation['kind'], requirement: string | null) =>
  ({ kind, requirement, profileFact: null, count: 2, total: 3 }) as RejectionRecommendation;
const first = step('show_in_resume', 'Команда от 20');
const second = step('match_vacancies', 'Брокерские системы');
const review = { firstStep: first, recommendations: [second] } as unknown as RejectionReview;

describe('withMarks (o07)', () => {
  it('без отметок разбор как есть', () => {
    expect(withMarks(review, {})).toEqual(review);
  });
  it('отмеченная первая рекомендация уступает место следующей', () => {
    const next = withMarks(review, { 'show_in_resume:Команда от 20': 'done' });
    expect(next.firstStep).toBe(second);
    expect(next.recommendations).toEqual([]);
  });
  it('«Не подходит» по второй скрывает только её', () => {
    const next = withMarks(review, { 'match_vacancies:Брокерские системы': 'unfit' });
    expect(next.firstStep).toBe(first);
    expect(next.recommendations).toEqual([]);
  });
  it('всё отмечено — первого шага нет', () => {
    const next = withMarks(review, {
      'show_in_resume:Команда от 20': 'done',
      'match_vacancies:Брокерские системы': 'unfit',
    });
    expect(next.firstStep).toBeNull();
  });
});
