import { CoachProviderError, type CoachProvider } from './coachProvider';
import { allowedModels, type ProviderId } from './modelRegistry';
import type { OpenRouterPoolSort } from './openRouterPools';
import type { ProviderRoute } from './providerQueue';
import {
  ResilientCoachProvider,
  type ResilientCoachProviderOptions,
} from './resilientCoachProvider';
import { queueStageTimeoutMs } from './stageTimeout';
import type { VertexConfig } from './vertexAi';

/**
 * Ступень цепочки механики: провайдер с ключом и его модель либо Gemini на
 * Vertex (модель берётся из `OPENQAREER_VERTEX_MODEL`, ключ — сервисный аккаунт).
 */
export type ChainStage =
  | {
      readonly provider: ProviderId;
      readonly model: string;
      readonly pool?: OpenRouterPoolSort;
      /** Низкое рассуждение вместо `high` из реестра: короткие служебные ответы. */
      readonly reasoningEffort?: 'low';
    }
  | { readonly provider: 'vertex' };

const DEEPSEEK_FLASH = { provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' } as const;
const DEEPSEEK_V4_FLASH = { provider: 'openrouter', model: 'deepseek/deepseek-v4-flash' } as const;
const DEEPSEEK_1017 = {
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash-1017',
} as const;
const GLM_FLASH = { provider: 'openrouter', model: 'z-ai/glm-5.3-flash' } as const;
/** Ступень на пуле fp8 (`openRouterPools.ts`): только где замер 02.12 показал выигрыш. */
const pooled = <T extends { provider: 'openrouter'; model: string }>(stage: T, pool: OpenRouterPoolSort = 'latency') => ({ ...stage, pool });

const lowReasoning = <T extends object>(stage: T) => ({ ...stage, reasoningEffort: 'low' as const });

/**
 * 02.12 (решение владельца, круги 5–7): три ступени OpenRouter, без Luna и Vertex. Цепочка меняется
 * только там, где замер на одних примерах не хуже текущей по годности, p50 и цене и строго лучше по
 * скорости или цене; иначе — текущая, а Luna или Vertex в хвосте заменены третьей моделью. Ниже — история.
 *
 * Цепочки моделей по механикам (решение владельца 28.10): у каждой механики
 * несколько ступеней, одна модель без запасной — это отказы. Бесплатных
 * маршрутов нет ни в одной: за две недели они не завершили ни одного хода.
 *
 * Порядок ступеней — по замеру 28.10 на реальных входах хода консультанта:
 * gpt-5.6-luna 4/4, deepseek-v4.1-flash 3/4, glm-5.3-flash 4/4.
 *
 * 23.11: Vertex выключен решением владельца 20.11 («не используем и не пополняем»): каждый вызов
 * терял время на отказе `credit_spent`. Vertex убран из всех цепочек, кроме последней ступени письма;
 * порядок остальных ступеней прежний. Ниже — история.
 *
 * Решение владельца 04.11: Vertex Gemini — ПЕРВАЯ ступень, пока идёт стартовый кредит Vertex (сгорает
 * около 09.11); ступени после него прежние (DeepSeek и GLM с повторами). Все вызовы Vertex идут через
 * одни ворота (`vertexCredit.ts`): общий потолок по журналу, дневной предел, срок кредита, отключение
 * на 6 часов при отказе биллинга и охлаждение при обычных сбоях. Закрытые ворота или отказ Vertex —
 * ступень не ответила, работа идёт дальше по цепочке, фон не останавливается (28.10: один вызов Vertex
 * над резервом закрыл фон на часы). Прежде Vertex был последней ступенью (B580, 29.10): его вызов по
 * каталогу $0,0066 против $0,0002 у deepseek-v4-flash; 01.11 за час 1 157 вызовов Gemini на $7,81,
 * пока DeepSeek остывал, а glm всегда отвечал 400. Кредит конечен, поэтому после срока цепочки
 * работают без Vertex.
 *
 * Механики, где кандидат ждёт (`campaignRoles`, `roleNames`, `linkedinDrafts`): после Vertex голова
 * цепочки стоит дважды — вторая попытка дешёвой ступени до дорогих. Очереди этих механик идут по
 * массиву подряд, без отбрасывания повторов; три попытки не берём, кандидат ждёт.
 *
 * Пункты резюме (`experienceBullets`) получили Vertex первым по тому же решению; ступени после него
 * прежние, потолок в `vertexChatTimeouts.ts`.
 * Диалог кандидата с консультантом (`coach`, `coachFree`) идёт без Vertex (решение владельца 04.11),
 * квиз (`skillQuizzes`) тоже (решение владельца 05.11).
 */
export const MODEL_CHAINS = {
  /** Ход консультанта: текущая цепочка, Luna в хвосте заменена GLM (02.12: быстрее и дешевле не нашлось). */
  coach: [DEEPSEEK_1017, DEEPSEEK_FLASH, GLM_FLASH],
  /** B579: Free — текущая цепочка и 1017 третьей; вызов 0,91 $ за 1000 против 1,18 у платного (02.12). */
  coachFree: [GLM_FLASH, DEEPSEEK_FLASH, DEEPSEEK_1017],
  /** Разбор резюме (B814): GLM → DeepSeek, Luna заменена 1017 — 02.12 p50 19,5 с и 2,69 $ против 49,2 с и 4,48 $. */
  resumeParsing: [GLM_FLASH, DEEPSEEK_FLASH, DEEPSEEK_1017],
  /** Пункты резюме: GLM первой (B814), затем 1017 и V4.1 — 02.12 6/6, p50 1,9 с, 0,33 $ против 2,8 с и 0,38 $ с Luna. */
  experienceBullets: [GLM_FLASH, DEEPSEEK_1017, DEEPSEEK_FLASH],
  /** B686: KPI из текста, таблицы или фото; Luna в хвосте заменена 1017. DeepSeek на фото пропускается. */
  kpiImport: [GLM_FLASH, DEEPSEEK_FLASH, DEEPSEEK_1017],
  /**
   * Требования вакансий, процент соответствия, факты кандидата, служебные шаги. Голова V4 на прежних
   * хостах; запасные 1017 и GLM — на пулах fp8 (`bulkLlmConfig.ts`): закреплённые хосты GLM 01.12
   * отвечали 429 в 5 из 6 вызовов. Подбор первым спрашивает 1017 (`vacancyFitAssessor.ts`).
   */
  bulk: [DEEPSEEK_V4_FLASH, DEEPSEEK_1017, GLM_FLASH],
  /** Названия ролей: повтор головы заменён 1017, Luna — GLM. */
  roleNames: [DEEPSEEK_FLASH, DEEPSEEK_1017, GLM_FLASH],
  /** Письмо, адаптация, разбор интервью и оценка ответа (B601, B640): Vertex в хвосте заменён 1017. */
  coverLetters: [DEEPSEEK_FLASH, GLM_FLASH, DEEPSEEK_1017],
  /** Разбор записи интервью: модели письма на пуле fp8 по цене — 02.12 6/6, p50 6,7 с и 0,40 $ против 7,0 с и 1,39 $. */
  interviewDebriefs: [pooled(DEEPSEEK_FLASH, 'price'), pooled(GLM_FLASH, 'price'), pooled(DEEPSEEK_1017, 'price')],
  /** Оценка ответа в тренажёре: на пуле fp8 по задержке — 02.12 6/6, p50 1,6 с и 0,16 $ против 1,7 с и 0,20 $. */
  interviewAnswerJudges: [pooled(DEEPSEEK_FLASH), pooled(GLM_FLASH), pooled(DEEPSEEK_1017)],
  /** B753: сообщение знакомому и рекрутёру — 02.12 с 1017 третьей 6/6, p50 4,3 с против 5/6 и 5,6 с. */
  contactMessages: [GLM_FLASH, DEEPSEEK_FLASH, DEEPSEEK_1017],
  /** Черновики LinkedIn: 1017 первой — 02.12 p50 6,3 с и 0,94 $ против 13,7 с и 1,86 $. */
  linkedinDrafts: [DEEPSEEK_1017, DEEPSEEK_FLASH, GLM_FLASH],
  /**
   * Квиз и перевод названий навыков: пул fp8 по задержке — 02.12 квиз p50 7,2 с и 0,54 $ против 9,6 с
   * и 0,71 $, перевод 0,5 с против 1,4 с.
   */
  skillQuizzes: [pooled(DEEPSEEK_1017), pooled(DEEPSEEK_FLASH), pooled(GLM_FLASH)],
  /** B743 · 2: подсказка задачи по цели; 1017 третьей. */
  goalTaskSuggestions: [DEEPSEEK_FLASH, GLM_FLASH, DEEPSEEK_1017],
  /** B750: задача System Design под вакансию; 1017 третьей. */
  systemDesignTasks: [DEEPSEEK_FLASH, GLM_FLASH, DEEPSEEK_1017],
  /** Скользящая сводка диалога (02.12): дешёвые модели на пуле fp8 по цене, рассуждение низкое. */
  dialogSummary: [lowReasoning(pooled(DEEPSEEK_V4_FLASH, 'price')), lowReasoning(pooled(GLM_FLASH, 'price')), lowReasoning(pooled(DEEPSEEK_1017, 'price'))],
  /** Структурный JSON без текста для человека: прежняя цепочка, Luna в ней не было. */
  campaignRoles: [DEEPSEEK_V4_FLASH, DEEPSEEK_V4_FLASH, GLM_FLASH],
} as const satisfies Record<string, readonly ChainStage[]>;

export type ModelMechanic = keyof typeof MODEL_CHAINS;

/** `vertex` или `provider:model` — так ступени пишутся в журнал и в отчёт. */
export function chainStageLabel(stage: ChainStage): string {
  return stage.provider === 'vertex' ? 'vertex' : `${stage.provider}:${stage.model}`;
}

/**
 * Маршруты ступеней с ключом, в порядке цепочки. Ступень без ключа или с
 * моделью вне реестра пропускается: хвоста из неназванных провайдеров нет —
 * в цепочку попадает только то, что в ней названо.
 */
export function chainRoutes(
  chain: readonly ChainStage[],
  credentials: Partial<Record<ProviderId, string>>,
): ProviderRoute[] {
  return chain.flatMap((stage) => {
    if (stage.provider === 'vertex') return [];
    const apiKey = credentials[stage.provider];
    const allowed = allowedModels(stage.provider).some((model) => model.id === stage.model);
    return apiKey && allowed
      ? [{ provider: stage.provider, apiKey, model: stage.model, ...(stage.pool ? { pool: stage.pool } : {}), ...(stage.reasoningEffort ? { reasoningEffort: stage.reasoningEffort } : {}) }]
      : [];
  });
}

/** Ступень, готовая к сборке: Gemini на Vertex или маршрут провайдера с ключом. */
export type ResolvedChainStage =
  | { readonly kind: 'vertex'; readonly vertex: VertexConfig; readonly label: string }
  | { readonly kind: 'route'; readonly route: ProviderRoute; readonly label: string };

/**
 * Ступени цепочки в её порядке. Vertex без сервисного аккаунта и провайдер без
 * ключа пропускаются, остальные сохраняют место.
 */
export function resolveChain(
  chain: readonly ChainStage[],
  credentials: Partial<Record<ProviderId, string>>,
  vertex: VertexConfig | undefined,
): ResolvedChainStage[] {
  return chain.flatMap((stage): ResolvedChainStage[] => {
    if (stage.provider === 'vertex') {
      return vertex ? [{ kind: 'vertex', vertex, label: `vertex:${vertex.model}` }] : [];
    }
    return chainRoutes([stage], credentials).map((route) => ({
      kind: 'route',
      route,
      label: `${route.provider}:${route.model}`,
    }));
  });
}

/**
 * Очередь консультанта по его цепочке: каждая ступень получает свой потолок,
 * последняя — длинный (ей некому уступить ход), отказ ступени ведёт к следующей.
 * Ход Free (`modelTier: 'free'`, B579) идёт по цепочке `coachFree`.
 */
export function buildCoachChainProvider(options: {
  credentials: Partial<Record<ProviderId, string>>;
  buildStage: (route: ProviderRoute, timeoutMs: number) => CoachProvider;
  onAttempts?: ResilientCoachProviderOptions['onAttempts'];
  now?: () => number;
}): CoachProvider {
  const paid = buildChainQueue(MODEL_CHAINS.coach, options);
  // Без ключа OpenRouter сводке нечем идти: ход остаётся без неё, сервер стартует.
  const dialogSummary = buildChainQueue(MODEL_CHAINS.dialogSummary, options);
  // Без ключа OpenRouter у Free нет ступеней: ход идёт по платной цепочке, сервер стартует.
  const free = chainRoutes(MODEL_CHAINS.coachFree, options.credentials).length
    ? buildChainQueue(MODEL_CHAINS.coachFree, options)
    : paid;
  return {
    createTurn: (input, idempotencyKey, turnOptions) =>
      (input.internalPurpose === 'dialog-summary' ? dialogSummary : input.modelTier === 'free' ? free : paid).createTurn(
        input,
        idempotencyKey,
        turnOptions,
      ),
  };
}

/** Без ключа OpenRouter (01.12: в цепочках только OpenRouter) сервер стартует, а ход отвечает 503. */
const UNAVAILABLE_COACH: CoachProvider = {
  createTurn: () => Promise.reject(new CoachProviderError('provider_unavailable', 503, true)),
};

function buildChainQueue(
  chain: readonly ChainStage[],
  options: Parameters<typeof buildCoachChainProvider>[0],
): CoachProvider {
  const routes = chainRoutes(chain, options.credentials);
  if (routes.length === 0) return UNAVAILABLE_COACH;
  return new ResilientCoachProvider({
    routes: routes.map((route, index) => ({
      id: route.provider,
      model: route.model,
      provider: options.buildStage(route, queueStageTimeoutMs(index, routes.length)),
    })),
    maxAttempts: chain.length,
    ...(options.onAttempts ? { onAttempts: options.onAttempts } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
}
