/**
 * B649: адреса 73 узлов карты экранов B640. Один узел — один адрес под `/app`.
 * Файл заморожен после волны 1: раздел правит только свой каталог, новая строка
 * здесь — отдельным PR через оркестратора.
 */
import { ACCOUNT_ROWS, ACCOUNT_TABS } from './routes/account';
import { CAREER_ROWS, CAREER_TABS } from './routes/career';
import { CONSULTANT_ROWS } from './routes/consultant';
import { DIARY_ROWS, DIARY_TABS } from './routes/diary';
import { PROFILE_ROWS, PROFILE_TABS } from './routes/profile';
import { RESPONSES_ROWS, RESPONSES_TABS } from './routes/responses';
import { TODAY_ROWS } from './routes/today';
import type { B640Node, B640TabSet, B640TabSetId } from './routes/types';
import { VACANCIES_ROWS, VACANCIES_TABS } from './routes/vacancies';

export { B640_SECTIONS } from './routes/types';
export type {
  B640Nav,
  B640Node,
  B640Section,
  B640Tab,
  B640TabSet,
  B640TabSetId,
  B640Template,
} from './routes/types';

const ROWS = [
  ...TODAY_ROWS,
  ...PROFILE_ROWS,
  ...CAREER_ROWS,
  ...VACANCIES_ROWS,
  ...RESPONSES_ROWS,
  ...CONSULTANT_ROWS,
  ...ACCOUNT_ROWS,
  ...DIARY_ROWS,
];

export const B640_NODES: readonly B640Node[] = ROWS.map(
  ([code, slug, section, nav, path, title, template, extra]) => ({
    code,
    slug,
    section,
    nav,
    path,
    title,
    template,
    ...extra,
  }),
);

export const B640_TAB_SETS: Readonly<Record<B640TabSetId, B640TabSet>> = {
  profile: PROFILE_TABS,
  career: CAREER_TABS,
  vacancies: VACANCIES_TABS,
  responses: RESPONSES_TABS,
  diary: DIARY_TABS,
  account: ACCOUNT_TABS,
};

/** Корень кабинета и адрес витрины общих компонентов. */
export const B640_HOME_PATH = '/app/today';
export const B640_KIT_PATH = '/app/kit';

const NODE_BY_CODE = new Map(B640_NODES.map((node) => [node.code, node]));

export function nodeByCode(code: string): B640Node | undefined {
  return NODE_BY_CODE.get(code);
}

export interface B640Match {
  readonly node: B640Node;
  readonly params: Readonly<Record<string, string>>;
}

function segmentsOf(path: string): string[] {
  return path.split(/[?#]/u)[0].split('/').filter(Boolean);
}

const COMPILED = B640_NODES.map((node) => ({ node, segments: segmentsOf(node.path) }));

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Из двух подходящих адресов важнее тот, у кого точное звено стоит раньше. */
function moreExact(candidate: readonly string[], best: readonly string[]): boolean {
  for (let index = 0; index < candidate.length; index += 1) {
    const exact = !candidate[index].startsWith(':');
    if (exact !== !best[index].startsWith(':')) return exact;
  }
  return false;
}

/**
 * Узел по адресу. Точное звено важнее параметра, считая слева: `/vacancies/saved`
 * — не вакансия, `/responses/offers/…` — всегда офферы, а не отклик с таким кодом.
 */
export function matchNode(path: string): B640Match | null {
  const segments = segmentsOf(path);
  if (segments.length === 1 && segments[0] === 'app') {
    const home = NODE_BY_CODE.get('s03');
    return home ? { node: home, params: {} } : null;
  }
  let best: (B640Match & { segments: readonly string[] }) | null = null;
  for (const candidate of COMPILED) {
    if (candidate.segments.length !== segments.length) continue;
    const params: Record<string, string> = {};
    const fits = candidate.segments.every((expected, index) => {
      if (!expected.startsWith(':')) return expected === segments[index];
      params[expected.slice(1)] = safeDecode(segments[index]);
      return true;
    });
    if (fits && (!best || moreExact(candidate.segments, best.segments))) {
      best = { node: candidate.node, params, segments: candidate.segments };
    }
  }
  return best ? { node: best.node, params: best.params } : null;
}

/** Адрес узла; параметр без значения — ошибка вызывающего кода. */
export function buildNodePath(code: string, params: Readonly<Record<string, string>> = {}): string {
  const node = NODE_BY_CODE.get(code);
  if (!node) throw new Error(`B640: нет узла ${code}`);
  return node.path.replace(/:([A-Za-z]+)/gu, (_, name: string) => {
    const value = params[name];
    if (!value) throw new Error(`B640: узлу ${code} нужен параметр ${name}`);
    return encodeURIComponent(value);
  });
}

/** Цепочка от корня раздела до узла: звенья пути вложенного экрана. */
export function crumbTrail(code: string): readonly B640Node[] {
  const trail: B640Node[] = [];
  const seen = new Set<string>();
  let current = NODE_BY_CODE.get(code);
  while (current && !seen.has(current.code)) {
    seen.add(current.code);
    trail.unshift(current);
    current = current.parent ? NODE_BY_CODE.get(current.parent) : undefined;
  }
  return trail;
}

export function crumbLabel(node: B640Node): string {
  return node.crumb ?? node.title;
}
