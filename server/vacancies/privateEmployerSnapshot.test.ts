import { describe, expect, it } from 'vitest';
import { PRIVATE_EMPLOYER } from '../../shared/privateEmployer';
import { maskPrivateVacancyCompany } from './privateEmployerMask';

const PERSON = 'Тестова Мария Петровна';

describe('B815: компания в отклике частного работодателя', () => {
  it('заменяет ФИО у вакансии с площадки', () => {
    const vacancy = {
      title: 'CIO',
      company: PERSON,
      url: 'https://hh.ru/vacancy/1',
      source: 'hh.ru',
    };
    expect(maskPrivateVacancyCompany(vacancy, 'cluster-1').company).toBe(PRIVATE_EMPLOYER);
    expect(maskPrivateVacancyCompany(vacancy, null).company).toBe(PRIVATE_EMPLOYER);
    expect(vacancy.company).toBe(PERSON);
  });

  it('не трогает компанию и запись, внесённую кандидатом руками', () => {
    const company = {
      title: 'CIO',
      company: 'Вектор Банк',
      url: 'https://hh.ru/vacancy/2',
      source: 'hh.ru',
    };
    expect(maskPrivateVacancyCompany(company, 'cluster-2')).toBe(company);
    const manual = { title: 'CIO', company: PERSON, url: '', source: 'other' };
    expect(maskPrivateVacancyCompany(manual, null)).toBe(manual);
  });
});
