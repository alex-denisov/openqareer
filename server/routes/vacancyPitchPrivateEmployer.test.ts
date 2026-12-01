import { describe, expect, it } from 'vitest';
import { PRIVATE_EMPLOYER } from '../../shared/privateEmployer';
import { generateVacancyPitch } from '../domain/vacancyPitchService';
import { resolvePitchVacancy } from './vacancyPitchRoutes';

const PERSON = 'Тестова Мария Петровна';
const cluster = (company: string, employerIsPerson?: boolean) => ({
  id: 'v1',
  canonicalTitle: 'Chief Information Officer',
  canonicalCompany: company,
  skills: [],
  canonicalLocation: 'Москва',
  isRemote: false,
  descriptionSummary: 'Роль',
  ...(employerIsPerson ? { employerIsPerson } : {}),
});
const resolve = (body: unknown, stored: unknown, pool?: unknown) =>
  resolvePitchVacancy(body as never, 'v1', stored as never, pool as never);

describe('B815: письмо частному работодателю', () => {
  it.each([
    ['ФИО из пула', resolve(undefined, cluster(PERSON))],
    ['признак площадки', resolve(undefined, cluster('Мария', true))],
    ['маска из клиента', resolve({ vacancy: { company: PRIVATE_EMPLOYER } }, cluster(PERSON))],
    ['ФИО из клиента', resolve({ vacancy: { company: PERSON } }, undefined)],
    [
      'вакансия пула',
      resolve(undefined, undefined, { title: 'CIO', company: 'Мария', employerIsPerson: true }),
    ],
  ])('не называет компанию: %s', (_name, vacancy) => {
    expect(vacancy.company).toBeUndefined();
  });

  it('оставляет настоящую компанию', () => {
    expect(resolve(undefined, cluster('Вектор Банк')).company).toBe('Вектор Банк');
  });

  it.each(['ru', 'en'] as const)('шаблонное письмо без компании читается: %s', (language) => {
    const pitch = generateVacancyPitch({
      vacancy: { id: 'v1', title: 'Chief Information Officer' },
      facts: [],
      language,
    });
    const all = [
      pitch.emailPitch.body,
      pitch.atsCoverLetter,
      pitch.contactMessage,
      pitch.linkedInNote,
    ].join('\n');
    expect(all).not.toMatch(
      /в вашей команды|команде вашей команды|undefined|«|Частный работодатель/u,
    );
    expect(pitch.emailPitch.body).toContain(
      language === 'ru'
        ? 'вакансия Chief Information Officer. '
        : 'the Chief Information Officer role',
    );
  });
});
