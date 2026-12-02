import {
  Check,
  CircleDashed,
  Clock,
  MinusCircle,
  PauseCircle,
  Prohibit,
  Warning,
  WarningCircle,
  XCircle,
  type Icon,
} from '@phosphor-icons/react';
import type { LinkStateCode, LinkType } from './companiesApi';

/** B817 stage 1: Russian labels and icons for the company screen. State is always text, not colour alone. */
export const LINK_STATE_LABEL: Readonly<Record<LinkStateCode, string>> = {
  waiting: 'Ждёт обхода',
  checking: 'Проверяется',
  working: 'Работает',
  empty: 'Вакансий нет',
  unparsed: 'Не разобрана',
  unreachable: 'Недоступна',
  closed: 'Закрыта',
  paused: 'На паузе',
  disabled: 'Выключена вами',
  not_polled: 'Не опрашивается',
};

export const LINK_STATE_ICON: Readonly<Record<LinkStateCode, Icon>> = {
  waiting: Clock,
  checking: CircleDashed,
  working: Check,
  empty: MinusCircle,
  unparsed: WarningCircle,
  unreachable: XCircle,
  closed: Prohibit,
  paused: PauseCircle,
  disabled: MinusCircle,
  not_polled: Warning,
};

/** Tone for the badge colour; the label carries the meaning. */
export function stateTone(code: LinkStateCode): 'ok' | 'warn' | 'bad' | 'muted' {
  if (code === 'working') return 'ok';
  if (code === 'unparsed' || code === 'unreachable' || code === 'closed') return 'bad';
  if (code === 'empty' || code === 'paused') return 'warn';
  return 'muted';
}

export const LINK_TYPE_LABEL: Readonly<Record<LinkType, string>> = {
  site: 'Страница вакансий',
  ats: 'Доска ATS',
  linkedin: 'LinkedIn',
  hh: 'hh.ru',
  other: 'Другое',
};

export const EMPTY_FIELD_LABEL: Readonly<Record<string, string>> = {
  website: 'сайт',
  careers: 'страница вакансий',
  ats: 'ATS',
  linkedin_id: 'LinkedIn ID',
  industry: 'отрасль',
  countries: 'страны',
};

export const SUSPICIOUS_LABEL: Readonly<Record<string, string>> = {
  slug: 'вместо названия адрес',
  leading_mark: 'знак в начале',
  outer_quotes: 'кавычки по краям',
  careers_tail: 'в конце Careers/Jobs',
};

export const SORT_LABEL = {
  vacancies: 'По вакансиям',
  demand: 'По спросу «Хочу»',
  checked: 'Давно не проверялись',
} as const;

/** `site:working` → "Страница вакансий: Работает". */
export function linkStateText(pair: string): string {
  const [type, state] = pair.split(':');
  const typeLabel = LINK_TYPE_LABEL[type as LinkType] ?? type;
  const stateLabel = LINK_STATE_LABEL[state as LinkStateCode] ?? state;
  return `${typeLabel}: ${stateLabel}`;
}

export function whenLabel(ms: number | null, now: number): string {
  if (ms === null) return 'не было';
  const minutes = Math.max(0, Math.round((now - ms) / 60_000));
  if (minutes < 1) return 'только что';
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} ч назад`;
  return `${Math.round(hours / 24)} дн назад`;
}

export function whenAheadLabel(ms: number | null, now: number): string {
  if (ms === null || ms <= now) return 'по расписанию';
  return `через ${Math.max(1, Math.round((ms - now) / 60_000))} мин`;
}
