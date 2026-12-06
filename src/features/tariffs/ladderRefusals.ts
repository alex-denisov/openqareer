import { CoachApiError } from '../coach/apiClient';

const DAY_MONTH = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });

function dateLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : DAY_MONTH.format(date);
}

/** Тексты отказов лестницы тарифов: без технических слов, с датой, где она есть. */
export function ladderRefusalText(error: CoachApiError): string | null {
  const when = dateLabel(error.details.resetsAt ?? error.details.changeAvailableFrom);
  switch (error.code) {
    case 'role_limit':
      return error.details.max === 1
        ? 'В подборе доступна одна роль. Больше ролей — на тарифе Standard.'
        : 'В подборе доступно до трёх ролей. Все роли — на тарифе Pro.';
    case 'role_change_locked':
      return when
        ? `Роль подбора можно сменить с ${when}.`
        : 'Роль подбора можно сменить раз в месяц.';
    case 'fit_limit_reached':
    case 'fit_guarded':
      return when
        ? `Проценты этого периода посчитаны. Обновится ${when}.`
        : 'Проценты этого периода посчитаны.';
    default:
      return null;
  }
}

/** Заменяет сообщение сервера на понятный текст; чужие ошибки не трогает. */
export function withLadderText(error: unknown): never {
  if (error instanceof CoachApiError) {
    const text = ladderRefusalText(error);
    if (text)
      throw new CoachApiError(text, error.code, error.retryable, error.fields, error.details);
  }
  throw error;
}
