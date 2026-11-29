import { useState } from 'react';
import {
  rejectionStepKey,
  type RejectionRecommendation,
  type RejectionReview,
  type RejectionStepMark,
} from '../../../../shared/rejectionReview';
import { Icon, useToast } from '../kit';
import { saveStepMark } from './data/rejectionReviewApi';
import { withMarks, type StepMarks } from './model/stepMarks';

export type MarkStep = (step: RejectionRecommendation, mark: RejectionStepMark) => void;

/** o07: отметки по рекомендациям — сразу на экране, запись в фоне, «Отменить» в тосте. */
export function useStepMarks(review: RejectionReview) {
  const [marks, setMarks] = useState<StepMarks>(review.marks ?? {});
  const toast = useToast();

  function put(key: string, mark: RejectionStepMark | null, before: StepMarks) {
    const { [key]: _dropped, ...rest } = before;
    setMarks(mark ? { ...rest, [key]: mark } : rest);
    return saveStepMark(key, mark).catch(() => {
      setMarks(before);
      toast.show({ text: 'Отметка не сохранилась. Повторите.' });
      throw new Error('step_mark_failed');
    });
  }

  const mark: MarkStep = (step, value) => {
    const key = rejectionStepKey(step);
    const before = marks;
    put(key, value, before)
      .then(() =>
        toast.show({
          text: value === 'done' ? 'Отмечено: готово' : 'Отмечено: не подходит',
          undo: {
            label: 'Отменить',
            onUndo: () => void put(key, null, before).catch(() => undefined),
          },
        }),
      )
      .catch(() => undefined);
  };

  return { shown: withMarks(review, marks), mark };
}

export function MarkButtons({
  step,
  onMark,
}: {
  readonly step: RejectionRecommendation;
  readonly onMark: MarkStep;
}) {
  return (
    <div className="rec-mark">
      <button className="row-act" type="button" onClick={() => onMark(step, 'done')}>
        <Icon name="check" />
        Готово
      </button>
      <button className="row-act" type="button" onClick={() => onMark(step, 'unfit')}>
        Не подходит
      </button>
    </div>
  );
}
