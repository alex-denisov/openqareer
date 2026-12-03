import type { SourcePauseReason } from '../../vacancies/sourceHealthVerdict';

/**
 * B817 stage 1: the single list of link states shown by the admin company
 * screen (ticket 5.3). Pure: it maps what the engine stored about a source to
 * a state, a plain-Russian reason and the raw code (shown only in "Подробнее").
 */
export const LINK_STATE_CODES = [
  'waiting',
  'checking',
  'working',
  'empty',
  'unparsed',
  'unreachable',
  'closed',
  'paused',
  'disabled',
  'not_polled',
] as const;
export type LinkStateCode = (typeof LINK_STATE_CODES)[number];

export const LINK_STATE_LABELS: Readonly<Record<LinkStateCode, string>> = {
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

/** Worst first: the order used to pick a company's worst and best link state. */
export const LINK_STATE_SEVERITY: readonly LinkStateCode[] = [
  'unparsed',
  'closed',
  'unreachable',
  'paused',
  'empty',
  'waiting',
  'checking',
  'not_polled',
  'disabled',
  'working',
];

export interface LinkStateInput {
  readonly sourceId: string | null;
  /** The admin switched the link off (stage 1: always true, the layer arrives in stage 2). */
  readonly enabled: boolean;
  readonly lastStatus: 'healthy' | 'degraded' | 'error' | null;
  readonly lastErrorMessage: string | null;
  readonly lastSyncAt: string | null;
  readonly itemsActive: number;
  readonly syncRequestedAt: string | null;
  readonly syncStartedAt: string | null;
  readonly pausedBecause: SourcePauseReason | null;
  readonly now: number;
}

export interface LinkState {
  readonly code: LinkStateCode;
  readonly label: string;
  /** Plain-Russian cause, or null when there is nothing to explain. */
  readonly reason: string | null;
  /** The raw engine message, for the "Подробнее" fold only. */
  readonly detail: string | null;
}

/** A manual run that never reported back is not "checking" after this long. */
const CHECKING_STALE_MS = 60 * 60_000;

function make(code: LinkStateCode, reason: string | null, detail: string | null = null): LinkState {
  return { code, label: LINK_STATE_LABELS[code], reason, detail };
}

function reasonForUnreachable(message: string): string {
  if (/\b429\b/.test(message)) return 'Сайт ограничил частоту запросов, обход повторится позже.';
  if (/\b(401|403)\b/.test(message)) return 'Сайт отказал платформе в доступе.';
  if (/\b5\d\d\b/.test(message)) return 'На стороне сайта ошибка, обход повторится позже.';
  if (/timeout|timed out|aborted/i.test(message))
    return 'Сайт не ответил вовремя, обход повторится позже.';
  if (/fetch failed|ENOTFOUND|ECONN|network/i.test(message))
    return 'Сайт не открылся, обход повторится позже.';
  if (/database is locked/i.test(message))
    return 'Платформа не успела записать результат, обход повторится сам.';
  return 'Чтение не удалось, обход повторится позже.';
}

function stateFromError(message: string): LinkState | null {
  if (/^board_closed\b/.test(message)) {
    return make(
      'closed',
      'Страница несколько обходов подряд не найдена. Нужен новый адрес.',
      message,
    );
  }
  if (/^source_not_configured\b/.test(message)) {
    return make('not_polled', 'Для чтения не хватает настройки на платформе.', message);
  }
  if (/corporate_source_quality_failed/.test(message)) {
    return make(
      'unparsed',
      'Страница открылась, но вакансии из неё не извлеклись или не прошли проверку качества.',
      message,
    );
  }
  if (/vacancy_source_payload_unreadable/.test(message)) {
    return make('unparsed', 'Страница открылась, но её содержимое не удалось прочитать.', message);
  }
  return null;
}

function inFlight(input: LinkStateInput): boolean {
  const started = input.syncStartedAt;
  if (!started) return false;
  const startedMs = Date.parse(started);
  if (Number.isNaN(startedMs) || input.now - startedMs > CHECKING_STALE_MS) return false;
  return !input.lastSyncAt || started > input.lastSyncAt;
}

function awaitingRead(input: LinkStateInput): boolean {
  if (input.lastSyncAt === null && input.lastStatus === null) return true;
  return (
    input.syncRequestedAt !== null &&
    (input.lastSyncAt === null || input.syncRequestedAt > input.lastSyncAt)
  );
}

export function linkState(input: LinkStateInput): LinkState {
  if (!input.enabled) return make('disabled', 'Вы выключили опрос этой ссылки.');
  if (!input.sourceId) return make('not_polled', 'Ссылка справочная, платформа её не читает.');
  if (inFlight(input)) return make('checking', 'Страница читается прямо сейчас.');
  if (awaitingRead(input)) return make('waiting', 'Ссылку прочитают на ближайшем обходе.');
  const message = input.lastErrorMessage?.trim() || null;
  const fromError = message ? stateFromError(message) : null;
  if (fromError) return fromError;
  if (input.lastStatus === 'error') {
    return make('unreachable', reasonForUnreachable(message ?? ''), message);
  }
  if (input.pausedBecause === 'links_not_opening') {
    return make('paused', 'Ссылки вакансий с этой страницы перестали открываться.');
  }
  if (input.pausedBecause === 'no_fresh_vacancies') {
    return make('paused', 'Давно нет свежих вакансий, плановый опрос приостановлен.');
  }
  if (input.itemsActive > 0) return make('working', null, message);
  return make('empty', 'Страница прочитана, но вакансий на ней нет. Проверьте адрес.');
}

/** The worst and best state among a company's links (by severity order). */
export function worstState(states: readonly LinkStateCode[]): LinkStateCode | null {
  return LINK_STATE_SEVERITY.find((code) => states.includes(code)) ?? null;
}

export function bestState(states: readonly LinkStateCode[]): LinkStateCode | null {
  return [...LINK_STATE_SEVERITY].reverse().find((code) => states.includes(code)) ?? null;
}

/** B817 stage 3b: the four sources a company is judged by in the admin list (`other` is not one of them). */
export const SOURCE_TYPES = ['site', 'ats', 'hh', 'linkedin'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** Sort rank stored in the summary: 0 = not computed yet, 1..10 = severity order (worst first), 11 = no link. */
export const SOURCE_RANK_UNSET = 0;
export const SOURCE_RANK_NONE = LINK_STATE_SEVERITY.length + 1;

export function stateRank(code: LinkStateCode): number {
  return LINK_STATE_SEVERITY.indexOf(code) + 1;
}

/** Reviewed companies whose source needs a human: errors, closed, paused, empty page. */
export const PROBLEM_STATES: readonly LinkStateCode[] = [
  'unparsed',
  'closed',
  'unreachable',
  'paused',
  'empty',
];
