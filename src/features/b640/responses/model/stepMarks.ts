import {
  rejectionStepKey,
  type RejectionReview,
  type RejectionStepMark,
} from '../../../../../shared/rejectionReview';

export type StepMarks = Readonly<Record<string, RejectionStepMark>>;

/** o07: отмеченные «Готово» и «Не подходит» рекомендации скрыты; первой становится следующая. */
export function withMarks(review: RejectionReview, marks: StepMarks): RejectionReview {
  const all = [...(review.firstStep ? [review.firstStep] : []), ...review.recommendations];
  const open = all.filter((step) => !marks[rejectionStepKey(step)]);
  if (open.length === all.length) return review;
  const [firstStep = null, ...recommendations] = open;
  return { ...review, firstStep, recommendations };
}
