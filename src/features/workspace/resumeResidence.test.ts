import { describe, expect, it } from 'vitest';
import { parseResumeContent } from './resumeParser';

const experience = `Experience
Head of Sales
Acme, London
January 2020 - Present
Education
London Business School`;

const cityOf = (header: string) => parseResumeContent(`${header}\n${experience}`).contact.location;

describe('город проживания из резюме', () => {
  it('не берёт город из мест работы и учёбы', () => {
    expect(cityOf('Anna Petrova\nHR Director')).toBeUndefined();
  });

  it('не берёт город из названия в шапке', () => {
    expect(cityOf('Anna Petrova\nMBA, London Business School')).toBeUndefined();
  });

  it.each([
    ['London, United Kingdom', 'London'],
    ['Москва | anna@example.com', 'Москва'],
    ['anna@example.com · Berlin', 'Berlin'],
    ['Проживает: Казань', 'Казань'],
  ])('берёт город из шапки «%s»', (line, city) => {
    expect(cityOf(`Anna Petrova\n${line}`)).toBe(city);
  });
});
