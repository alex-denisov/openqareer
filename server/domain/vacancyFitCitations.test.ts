import { describe, expect, it } from 'vitest';
import type { VacancyFitRequirementAssessment } from '../../shared/vacancyFit';
import type { ResumeDraft } from './resumeDraft';
import { citationTitles, vacancyFitCitations } from './vacancyFitCitations';

const draft = {
  candidate: {},
  experience: [
    {
      id: 'exp-2',
      chronologyMemoryId: 'c2',
      title: 'VP of Technology & IT Operations',
      employer: 'Россети Цифра',
      current: false,
      bulletMemoryIds: ['m-bullet'],
      skills: ['Budget Management'],
    },
    {
      id: 'exp-4',
      chronologyMemoryId: 'c4',
      title: 'CIO',
      employer: 'Enterprise Energy IT Services',
      employerRealName: 'Финтех Лаб',
      current: false,
      bulletMemoryIds: [],
      descriptionMemoryId: 'm-desc',
    },
  ],
  education: [
    {
      id: 'edu-2',
      evidenceMemoryId: 'e',
      institution: 'МИСИС',
      qualification: 'Bachelor of Engineering',
    },
  ],
  languages: [],
} as unknown as ResumeDraft;

const titles = new Map([
  ['VP of Technology & IT Operations', 'Вице-президент по технологиям'],
  ['CIO', 'ИТ-директор'],
  ['Bachelor of Engineering', 'бакалавр инженерии'],
]);

const assess = (
  requirementId: string,
  status: VacancyFitRequirementAssessment['status'],
  ...facts: (readonly [string, string])[]
): VacancyFitRequirementAssessment => ({
  requirementId,
  status,
  evidence: facts.map(([factId, quote]) => ({ factId, quote })),
});

const cite = (assessments: readonly VacancyFitRequirementAssessment[]) =>
  vacancyFitCitations({
    requirementIds: assessments.map((item) => item.requirementId),
    assessments,
    draft,
    titles,
  });

describe('vacancyFitCitations: «Место · коротко» по-русски, без повторов', () => {
  it('место работы и должность вместо английской цитаты', () => {
    const lines = cite([
      assess('a', 'matched', [
        'profile:experience:exp-2',
        'Grew annual revenue from 230 to 920 million rubles (+300%).',
      ]),
    ]);
    expect(lines).toEqual({ a: 'Россети Цифра · Вице-президент по технологиям' });
  });

  it('настоящее название компании вместо маски; факт из записей о себе — по месту, где он записан', () => {
    const lines = cite([
      assess('a', 'matched', ['m-desc', 'Built entire technology infrastructure from scratch']),
      assess('b', 'partial', ['m-bullet', 'Мы внедряли IoT и ERP.']),
    ]);
    expect(lines).toEqual({
      a: 'Финтех Лаб · ИТ-директор',
      b: 'Россети Цифра · Мы внедряли IoT и ERP',
    });
  });

  it('тег навыка заменяется местом, где навык указан', () => {
    const lines = cite([assess('a', 'matched', ['profile:skill:s1', 'Budget Management'])]);
    expect(lines).toEqual({ a: 'Россети Цифра · Вице-президент по технологиям' });
  });

  it('тег навыка без места работы не показывается', () => {
    expect(cite([assess('a', 'matched', ['profile:skill:s9', 'Security'])])).toEqual({});
  });

  it('одна строка не повторяется: следующему требованию — другая или никакой', () => {
    const lines = cite([
      assess('a', 'matched', ['profile:experience:exp-2', 'Managed 9 direct reports']),
      assess(
        'b',
        'matched',
        ['profile:experience:exp-2', 'Rebuilt leadership'],
        ['profile:experience:exp-4', 'Led multinational team'],
      ),
      assess('c', 'matched', ['profile:experience:exp-2', 'Improved profitability']),
    ]);
    expect(lines).toEqual({
      a: 'Россети Цифра · Вице-президент по технологиям',
      b: 'Финтех Лаб · ИТ-директор',
    });
  });

  it('стаж — короткая русская строка без места; образование — вуз и квалификация', () => {
    const lines = cite([
      assess('a', 'matched', [
        'profile:tenure',
        'Общий стаж работы: 15 лет (по датам мест работы); на руководящих ИТ-должностях: 11 лет',
      ]),
      assess('b', 'partial', ['profile:education:edu-2', 'Bachelor of Engineering - BE']),
    ]);
    expect(lines).toEqual({ a: 'Общий стаж работы: 15 лет', b: 'МИСИС · бакалавр инженерии' });
  });

  it('без перевода должности — только место, не английский текст', () => {
    const lines = vacancyFitCitations({
      requirementIds: ['a'],
      assessments: [assess('a', 'matched', ['profile:experience:exp-2', 'Managed budget'])],
      draft,
      titles: new Map(),
    });
    expect(lines).toEqual({ a: 'Россети Цифра' });
  });

  it('без резюме — пусто', () => {
    expect(
      vacancyFitCitations({
        requirementIds: ['a'],
        assessments: [assess('a', 'matched', ['profile:experience:exp-2', 'x'])],
        draft: undefined,
        titles,
      }),
    ).toEqual({});
  });
});

describe('citationTitles', () => {
  it('английские должности и квалификации процитированных мест — на перевод', () => {
    const names = citationTitles(draft, [
      assess('a', 'matched', ['profile:experience:exp-2', 'x'], ['profile:education:edu-2', 'y']),
      assess('b', 'matched', ['m-desc', 'z']),
    ]);
    expect([...names].sort()).toEqual([
      'Bachelor of Engineering',
      'CIO',
      'VP of Technology & IT Operations',
    ]);
  });
});
