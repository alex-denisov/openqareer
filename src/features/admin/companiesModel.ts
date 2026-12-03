import {
  Check,
  CircleDashed,
  Clock,
  LinkBreak,
  MinusCircle,
  PauseCircle,
  Prohibit,
  Warning,
  WarningCircle,
  XCircle,
  type Icon,
} from '@phosphor-icons/react';
import { pluralRu } from '../../../shared/pluralRu';
import type {
  CompanySortKey,
  LinkStateCode,
  LinkType,
  SourceCell,
  SourceStatus,
  SourceType,
} from './companiesApi';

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

/** The four sources, in the order of the columns. */
export const SOURCE_LABEL: Readonly<Record<SourceType, string>> = {
  site: 'Сайт',
  ats: 'ATS',
  hh: 'hh.ru',
  linkedin: 'LinkedIn',
};

export const SOURCE_STATUS_LABEL: Readonly<Record<SourceStatus, string>> = {
  ...LINK_STATE_LABEL,
  none: 'Нет ссылки',
  problem: 'Нужно внимание',
};

const VACANCY_FORMS: [string, string, string] = ['вакансия', 'вакансии', 'вакансий'];

/** Text of one source cell; state is always words, never colour alone. */
export function sourceCellText(cell: SourceCell): string {
  if (cell.code === null) return SOURCE_STATUS_LABEL.none;
  const label = LINK_STATE_LABEL[cell.code];
  return cell.code === 'working' && cell.vacancies !== null
    ? `${label}, ${pluralRu(cell.vacancies, VACANCY_FORMS)}`
    : label;
}

export function sourceCellIcon(cell: SourceCell): Icon {
  return cell.code === null ? LinkBreak : LINK_STATE_ICON[cell.code];
}

export function sourceCellTone(cell: SourceCell): 'ok' | 'warn' | 'bad' | 'muted' {
  return cell.code === null ? 'muted' : stateTone(cell.code);
}

export const SORT_LABEL: Readonly<Record<CompanySortKey, string>> = {
  vacancies: 'По вакансиям',
  demand: 'По спросу «Хочу»',
  checked: 'Давно не проверялись',
  site: 'Сайт: проблемные сверху',
  site_desc: 'Сайт: рабочие сверху',
  ats: 'ATS: проблемные сверху',
  ats_desc: 'ATS: рабочие сверху',
  hh: 'hh.ru: проблемные сверху',
  hh_desc: 'hh.ru: рабочие сверху',
  linkedin: 'LinkedIn: проблемные сверху',
  linkedin_desc: 'LinkedIn: рабочие сверху',
};

export const VIEW_LABEL = {
  all: 'Все компании',
  reviewed: 'Разобранные',
  problem: 'С проблемой',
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
