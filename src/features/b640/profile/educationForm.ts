import { monthInputValue } from '../../resume/experienceDate';
import type { ResumeDraft } from '../../resume/resumeTypes';

type Education = ResumeDraft['education'][number];

export interface EducationForm {
  readonly institution: string;
  readonly qualification: string;
  /** `ГГГГ-ММ` или пусто. */
  readonly start: string;
  readonly end: string;
  readonly studying: boolean;
}

export type EducationFormErrors = Partial<Record<'institution' | 'period', string>>;

/** p07c: форма правки образования из записи профиля. */
export function educationFormOf(entry: Education): EducationForm {
  const end = monthInputValue(entry.endDate);
  return {
    institution: entry.institution ?? '',
    qualification: entry.qualification ?? '',
    start: monthInputValue(entry.startDate),
    end,
    studying: !entry.endDate?.trim() && Boolean(entry.startDate?.trim()),
  };
}

export function validateEducation(form: EducationForm): EducationFormErrors {
  if (!form.institution.trim()) return { institution: 'Укажите учебное заведение' };
  if (!form.studying && form.start && form.end && form.end < form.start) {
    return { period: 'Окончание раньше начала' };
  }
  return {};
}

function filled(value: string): string | undefined {
  return value.trim() || undefined;
}

/** Новый черновик с правкой одной записи; «ещё учусь» — без окончания. */
export function applyEducation(
  draft: ResumeDraft,
  entryId: string,
  form: EducationForm,
): ResumeDraft {
  return {
    ...draft,
    education: draft.education.map((item) => {
      if (item.id !== entryId) return item;
      const { institution: _i, qualification: _q, startDate: _s, endDate: _e, ...rest } = item;
      const next: Education = {
        ...rest,
        ...(filled(form.institution) ? { institution: filled(form.institution) } : {}),
        ...(filled(form.qualification) ? { qualification: filled(form.qualification) } : {}),
        ...(filled(form.start) ? { startDate: filled(form.start) } : {}),
        ...(!form.studying && filled(form.end) ? { endDate: filled(form.end) } : {}),
      };
      return next;
    }),
  };
}

/** Отмена правки: запись возвращается как была. */
export function restoreEducation(draft: ResumeDraft, original: Education): ResumeDraft {
  return {
    ...draft,
    education: draft.education.map((item) => (item.id === original.id ? original : item)),
  };
}
