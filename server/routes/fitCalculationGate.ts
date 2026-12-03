import type { FastifyReply, FastifyRequest } from 'fastify';
import type { VacancyFitInput } from '../domain/vacancyFit';
import type { RouteDeps } from './deps';
import { sendError } from './helpers';

type GateDeps = Partial<Pick<RouteDeps, 'config' | 'billingRepository'>>;
type PairInput = Pick<VacancyFitInput, 'vacancyId' | 'profileContextHash'>;

export interface FitRefusal {
  readonly status: 402 | 429;
  readonly code: 'fit_limit_reached' | 'fit_guarded';
  readonly message: string;
  readonly details: Readonly<Record<string, unknown>>;
}

/** Талон на списанную единицу: `release` возвращает её, если расчёт не поставлен в очередь. */
export interface FitTicket {
  readonly release: () => void;
}

const NO_TICKET: FitTicket = { release: () => undefined };
const NEEDS_CALCULATION = new Set(['not_requested', 'failed', 'refreshing']);

/** Ключ пары «вакансия + версия профиля»: повтор пары не считается новым расчётом. */
export const fitPairKey = (input: PairInput): string =>
  `${input.vacancyId}|${input.profileContextHash ?? ''}`;

function ladderOf(deps: GateDeps) {
  return deps.config?.billingEnforcement === true ? deps.billingRepository?.ladder : undefined;
}

/**
 * Лестница 03.12, открытая карточка или сравнение своей вакансии: Free тратит одну из 20 ручных
 * попыток в месяц, платные тарифы — квоту расчётов подбора, и только на новую пару. Без включённого
 * биллинга ворота открыты. Сообщения без технических слов.
 */
export function admitFitCalculation(
  deps: GateDeps,
  candidateId: string,
  input: PairInput,
  state: string,
): { readonly refusal: FitRefusal | null; readonly ticket: FitTicket } {
  const ladder = ladderOf(deps);
  if (!ladder || !NEEDS_CALCULATION.has(state)) return { refusal: null, ticket: NO_TICKET };
  const now = new Date().toISOString();
  const manual = ladder.consumeManualFit(candidateId, input.vacancyId, now);
  if (manual.kind === 'exhausted') {
    return {
      refusal: {
        status: 402,
        code: 'fit_limit_reached',
        message: 'Проценты этого месяца посчитаны. Обновление — в начале следующего месяца.',
        details: {
          limit: manual.limit,
          used: manual.used,
          resetsAt: manual.resetsAt,
          upgradePlan: 'basic',
        },
      },
      ticket: NO_TICKET,
    };
  }
  const paid = ladder.consumeFitCalculation(candidateId, fitPairKey(input), now);
  if (paid.kind === 'allowed' || paid.kind === 'busy') {
    const release = () => {
      ladder.releaseManualFit(candidateId, input.vacancyId, now);
      ladder.releaseFitCalculation(candidateId, fitPairKey(input), now);
    };
    return { refusal: null, ticket: { release } };
  }
  ladder.releaseManualFit(candidateId, input.vacancyId, now);
  const guarded = paid.kind === 'guarded';
  return {
    refusal: {
      status: guarded ? 429 : 402,
      code: guarded ? 'fit_guarded' : 'fit_limit_reached',
      message: 'Проценты этого периода посчитаны. Обновление — в начале следующего периода.',
      details: { limit: paid.limit, used: paid.used, resetsAt: paid.resetsAt },
    },
    ticket: NO_TICKET,
  };
}

/**
 * Фоновый подбор (страница, догрузка, фоновый проход). Free автоматически не считает. Платные тарифы
 * тратят квоту на новую пару; системный пересчёт после смены версии алгоритма (`system`) квоту не
 * списывает. `null` — расчёт не ставим; иначе талон для отката при сбое.
 */
export function admitBackgroundFit(
  deps: GateDeps,
  candidateId: string,
  input: PairInput,
  mode: 'charge' | 'system' = 'charge',
): FitTicket | null {
  const ladder = ladderOf(deps);
  if (!ladder) return NO_TICKET;
  const now = new Date().toISOString();
  if (ladder.planOf(candidateId, now) === 'free' && ladder.isMetered(candidateId, now)) return null;
  if (mode === 'system') return NO_TICKET;
  const result = ladder.consumeFitCalculation(candidateId, fitPairKey(input), now);
  if (result.kind !== 'allowed') return null;
  return { release: () => ladder.releaseFitCalculation(candidateId, fitPairKey(input), now) };
}

/** Страница пар за одну транзакцию: какие из них можно ставить в очередь (платные тарифы). */
export function admitBackgroundBatch<T extends PairInput>(
  deps: GateDeps,
  candidateId: string,
  inputs: readonly T[],
): readonly T[] {
  const ladder = ladderOf(deps);
  if (!ladder) return inputs;
  const now = new Date().toISOString();
  if (ladder.planOf(candidateId, now) === 'free' && ladder.isMetered(candidateId, now)) return [];
  const batch = ladder.consumeFitCalculations(candidateId, inputs.map(fitPairKey), now);
  return inputs.filter((input) => batch.allowed.has(fitPairKey(input)));
}

export function sendFitRefusal(reply: FastifyReply, request: FastifyRequest, refusal: FitRefusal) {
  return sendError(
    reply,
    request,
    refusal.status,
    refusal.code,
    refusal.message,
    false,
    undefined,
    {
      ...refusal.details,
    },
  );
}
