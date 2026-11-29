import type { FastifyReply } from 'fastify';
import { describe, expect, it } from 'vitest';
import type { VacancyFitView } from '../../shared/vacancyFit';
import type { RouteDeps } from './deps';
import { vacancyFitCitedView } from './vacancyFitCitedView';

const reply = { log: { warn: () => undefined } } as unknown as FastifyReply;

const draft = {
  candidate: {},
  experience: [
    {
      id: 'exp-2',
      chronologyMemoryId: 'c',
      title: 'Head of IT',
      employer: 'Россети Цифра',
      current: false,
      bulletMemoryIds: [],
    },
  ],
  education: [],
  languages: [],
};

const view = {
  state: 'ready',
  requirements: [
    { id: 'a', text: 'Budget management', label: 'Budget Planning' },
    { id: 'b', text: 'Руководство командой', label: 'Руководство командой' },
  ],
  result: {
    assessments: [
      {
        requirementId: 'a',
        status: 'matched',
        evidence: [{ factId: 'profile:experience:exp-2', quote: 'Managed IT budget of $4M' }],
      },
      {
        requirementId: 'b',
        status: 'matched',
        evidence: [{ factId: 'profile:experience:exp-2', quote: 'Led 250 people' }],
      },
    ],
  },
} as unknown as VacancyFitView;

function deps(translate?: (names: readonly string[]) => Promise<ReadonlyMap<string, string>>) {
  return {
    candidateStore: { getSnapshot: () => ({ resume: { draft } }) },
    ...(translate ? { skillNameTranslator: { translate } } : {}),
  } as unknown as RouteDeps;
}

describe('vacancyFitCitedView (B800, 29.11)', () => {
  it('русские названия и строка «Место · должность» без повтора', async () => {
    const translated = await vacancyFitCitedView(
      deps(async (names) => new Map(names.map((name) => [name, `рус:${name}`]))),
      reply,
      'c1',
      view,
    );
    expect(translated.requirements.map((item) => item.label)).toEqual([
      'рус:Budget Planning',
      'Руководство командой',
    ]);
    expect(translated.cited).toEqual({ a: 'Россети Цифра · рус:Head of IT' });
  });

  it('модель не успела — место без английской должности, ответ не ждёт', async () => {
    const started = Date.now();
    const slow = await vacancyFitCitedView(
      deps(() => new Promise(() => undefined)),
      reply,
      'c2',
      { ...view, requirements: [{ ...view.requirements[0]!, label: 'Cost Tracking' }] },
      50,
    );
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(slow.cited).toEqual({ a: 'Россети Цифра' });
  });

  it('должность «следует из опыта» тоже по-русски', async () => {
    const implied = {
      ...view,
      result: { ...view.result!, implied: [{ requirementId: 'a', role: 'VP of Engineering' }] },
    } as VacancyFitView;
    const out = await vacancyFitCitedView(
      deps(async (names) => new Map(names.map((name) => [name, `рус:${name}`]))),
      reply,
      'c4',
      implied,
    );
    expect(out.result?.implied).toEqual([{ requirementId: 'a', role: 'рус:VP of Engineering' }]);
  });

  it('без результата расчёта вид не меняется', async () => {
    const pending = { state: 'processing', requirements: [] } as unknown as VacancyFitView;
    expect(await vacancyFitCitedView(deps(), reply, 'c3', pending)).toBe(pending);
  });
});
