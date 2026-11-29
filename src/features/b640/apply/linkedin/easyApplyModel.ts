import type { QuestionnaireQuestion } from '../../../../../shared/applicationQuestionnaire';
import { answerOf, type AnswerDraft } from '../model/formModel';

export type EasyApplyKey =
  'name' | 'email' | 'phone' | 'city' | 'years' | 'right' | 'visa' | 'salary' | 'start';

export interface EasyApplyField {
  readonly key: EasyApplyKey;
  readonly skill?: string;
  readonly value: string;
}

export interface EasyApplyPayload {
  readonly fields: readonly EasyApplyField[];
  readonly answers: readonly { readonly text: string; readonly value: string }[];
}

const FIXED: Readonly<Record<string, EasyApplyKey>> = {
  'std-name': 'name',
  'std-email': 'email',
  'std-phone': 'phone',
  'std-city': 'city',
  'std-salary': 'salary',
  'std-start': 'start',
};

/** Номер вакансии LinkedIn из ссылки отклика; другая площадка — `null`. */
export function linkedinJobId(url: string | null): string | null {
  try {
    const parsed = new URL(url ?? '');
    if (!/(^|\.)linkedin\.com$/u.test(parsed.hostname)) return null;
    const id =
      /\/jobs\/view\/(?:[^/]*-)?(\d{1,20})\/?$/u.exec(parsed.pathname)?.[1] ??
      parsed.searchParams.get('currentJobId');
    return id && /^\d{1,20}$/u.test(id) ? id : null;
  } catch {
    return null;
  }
}

function keyOf(question: QuestionnaireQuestion): Omit<EasyApplyField, 'value'> | null {
  const fixed = FIXED[question.id];
  if (fixed) return { key: fixed };
  if (question.id.startsWith('std-right-')) return { key: 'right' };
  if (question.id.startsWith('std-visa-')) return { key: 'visa' };
  const skill = question.id.startsWith('std-years-')
    ? /: (.+)\?$/u.exec(question.text)?.[1]?.trim()
    : undefined;
  return skill ? { key: 'years', skill } : null;
}

/** Подтверждённые ответы для формы Easy Apply: типовые — по смыслу, прочие — по тексту вопроса. */
export function easyApplyPayload(
  questions: readonly QuestionnaireQuestion[],
  draft: AnswerDraft,
): EasyApplyPayload {
  const given = questions
    .map((question) => ({ question, value: answerOf(draft, question.id).trim() }))
    .filter(({ value }) => value);
  return {
    fields: given.flatMap(({ question, value }) => {
      const key = keyOf(question);
      return key ? [{ ...key, value }] : [];
    }),
    answers: given
      .filter(({ question }) => !question.id.startsWith('std-'))
      .map(({ question, value }) => ({ text: question.text, value })),
  };
}
