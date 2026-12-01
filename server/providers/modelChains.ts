import type { CoachProvider } from './coachProvider';
import { allowedModels, type ProviderId } from './modelRegistry';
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
  { readonly provider: ProviderId; readonly model: string } | { readonly provider: 'vertex' };

const VERTEX = { provider: 'vertex' } as const;
const LUNA = { provider: 'openai', model: 'gpt-5.6-luna' } as const;
const DEEPSEEK_FLASH = { provider: 'openrouter', model: 'deepseek/deepseek-v4.1-flash' } as const;
const DEEPSEEK_V4_FLASH = { provider: 'openrouter', model: 'deepseek/deepseek-v4-flash' } as const;
const DEEPSEEK_1017 = {
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash-1017',
} as const;
const GLM_FLASH = { provider: 'openrouter', model: 'z-ai/glm-5.3-flash' } as const;

/**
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
  /**
   * Ход консультанта, его роли, сводка беседы, тренажёр интервью, запас служебных шагов.
   * B580 (решение владельца 29.10): платные тарифы — deepseek-v4.1-flash-1017 с запасной
   * deepseek-v4.1-flash; luna последней — обе первые ступени идут через OpenRouter, и его
   * авария не должна оставить ход без ответа.
   */
  coach: [DEEPSEEK_1017, DEEPSEEK_FLASH, LUNA],
  /** B579: 30 ходов Free в месяц — glm-5.3-flash (замер 28.10: 4/4 хода), запасная deepseek. */
  coachFree: [GLM_FLASH, DEEPSEEK_FLASH],
  /**
   * Разбор резюме: только платные маршруты (решение владельца 28.10). Порядок — решение владельца
   * 26.11 (B814): GLM → DeepSeek → OpenAI, для пунктов резюме и KPI тот же. Vertex из того решения
   * не добавлен: выключен 20.11, а на разборе резюме 04.11 терял опыт работы.
   */
  resumeParsing: [GLM_FLASH, DEEPSEEK_FLASH, LUNA],
  /**
   * Пункты резюме из фактов беседы: текст в профиль кандидата, качество важнее цены,
   * вызов редкий (раз на набор фактов). Замер 29.10 на 65 фактах adenisov.test:
   * luna — 14 чистых пунктов за 36–43 с; glm — 12 пунктов за 63 с, слабее; deepseek
   * v4.1-flash тратит все 16 000 токенов на рассуждение и не отвечает.
   * B814: GLM первой (решение владельца 26.11). DeepSeek из того порядка не добавлен: замер 01.12 —
   * 0 ответов из 3 за 54–248 с, кандидат ждал бы его перед luna.
   */
  experienceBullets: [GLM_FLASH, LUNA],
  /**
   * B686: разбор KPI из текста, таблицы или фото слайда. Кандидат ждёт ответа. Фото читают GLM и
   * luna (вход изображения по каталогу OpenRouter 23.11); DeepSeek на фото пропускается.
   */
  kpiImport: [GLM_FLASH, DEEPSEEK_FLASH, LUNA],
  /** Требования вакансий, процент соответствия, факты кандидата, служебные шаги. */
  bulk: [DEEPSEEK_V4_FLASH, GLM_FLASH],
  /**
   * Тексты, которые читает человек: дешёвая ступень первой, luna — запас по качеству. Без Vertex
   * (выключен решением владельца 20.11): прод 23.11 каждое называние начиналось с отказа
   * «vertex skipped: credit_spent», и «Карьера» ждала его в каждой роли.
   */
  roleNames: [DEEPSEEK_FLASH, DEEPSEEK_FLASH, LUNA],
  /**
   * Сопроводительное письмо (решение владельца, B601, 06.11): порядок по его чтению писем на настоящем
   * мастер-профиле. Отменяет для письма правило «Gemini первым» от 04.11.
   */
  /**
   * B640, 10.11 (решение CPO): по одному вызову в порядке, утверждённом владельцем. Повтор DeepSeek
   * убран: во время сбоя 07:30–08:00 он только добавлял ожидание, а отказ проверки у GLM теперь ловит
   * и искажённые слова (`letterWordDistortion.ts`). Gemini пропускается, пока у Vertex нет бонуса
   * (`vertexCredit.ts`, кончился 09.11).
   */
  coverLetters: [DEEPSEEK_FLASH, GLM_FLASH, VERTEX],
  /**
   * B753 (решение CPO 23.11): сообщение знакомому и рекрутёру — короткий текст, DeepSeek на нём
   * упирался в 8 с потолка в каждом черновике (прод 22–23.11), отвечал GLM. GLM первым, DeepSeek
   * запасом, без Vertex; после отказа обоих — шаблон. Цепочка письма (B601) не меняется.
   */
  contactMessages: [GLM_FLASH, DEEPSEEK_FLASH],
  linkedinDrafts: [DEEPSEEK_FLASH, DEEPSEEK_FLASH, LUNA],
  /**
   * Квиз по навыку профиля (блок A, пакет 3): вопросы читает кандидат, поэтому
   * цепочка консультанта, а не фон. Без Vertex (решение владельца 05.11): кандидат ждёт,
   * замер 13,1 с на Vertex против 6,0 с на DeepSeek.
   */
  skillQuizzes: [DEEPSEEK_1017, DEEPSEEK_FLASH, LUNA],
  /**
   * B743 · 2: одна подсказка задачи по цели в карточке цели. Вызов короткий и частый (раз на
   * изменение данных цели), поэтому дешёвая ступень первой; в запросе данные кандидата — только
   * OpenRouter с запретом сбора данных (`personal`), без Vertex (выключен решением владельца 20.11).
   */
  goalTaskSuggestions: [DEEPSEEK_FLASH, GLM_FLASH],
  /** B750: задача System Design под вакансию; вход — только публичный текст вакансии. */
  systemDesignTasks: [DEEPSEEK_FLASH, GLM_FLASH],
  /** Структурный JSON без текста для человека: как фон. */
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
    return apiKey && allowed ? [{ provider: stage.provider, apiKey, model: stage.model }] : [];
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
  // Без ключа OpenRouter у Free нет ступеней: ход идёт по платной цепочке, сервер стартует.
  const free = chainRoutes(MODEL_CHAINS.coachFree, options.credentials).length
    ? buildChainQueue(MODEL_CHAINS.coachFree, options)
    : paid;
  return {
    createTurn: (input, idempotencyKey, turnOptions) =>
      (input.modelTier === 'free' ? free : paid).createTurn(input, idempotencyKey, turnOptions),
  };
}

function buildChainQueue(
  chain: readonly ChainStage[],
  options: Parameters<typeof buildCoachChainProvider>[0],
): ResilientCoachProvider {
  const routes = chainRoutes(chain, options.credentials);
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
