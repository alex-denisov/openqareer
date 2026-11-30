import { describe, expect, it } from 'vitest';
import { interviewVacancyAsks } from '../../../server/domain/interviewVacancyAsks';
import {
  SNOWFLAKE_AI_FUNCTIONS,
  SOLAR_PLANT_ENGINEER,
} from '../../../server/domain/__fixtures__/interviewVacancyDescriptions';
import { generateInterviewPrepBrief, type InterviewVacancyTarget } from './interviewPrepEngine';

/**
 * B635, возврат 30.11: у Snowflake и энергетика Intouch десять вопросов и десять «Спросите
 * сами» совпадали — отличались только должность и компания.
 */
const snowflake: InterviewVacancyTarget = {
  id: 'snowflake',
  title: 'Director of Engineering, AI Functions',
  company: 'Snowflake',
  descriptionSummary: SNOWFLAKE_AI_FUNCTIONS,
};
const intouch: InterviewVacancyTarget = {
  id: 'intouch',
  title: 'Технический директор / Ведущий инженер СЭС (СНЭ)',
  company: 'Intouch Group',
  descriptionSummary: SOLAR_PLANT_ENGINEER,
};

function brief(vacancy: InterviewVacancyTarget) {
  const asks = interviewVacancyAsks(vacancy.descriptionSummary ?? '');
  return generateInterviewPrepBrief({ vacancy, facts: [], asks });
}

/** Без должности и компании: совпадение шаблона с подставленным названием — то же совпадение. */
const shape = (text: string, vacancy: InterviewVacancyTarget) =>
  text.replaceAll(vacancy.title, '{title}').replaceAll(vacancy.company ?? '', '{company}');

describe('подготовка к интервью по описанию вакансии (B635)', () => {
  it('две вакансии с разными описаниями не делят ни одного вопроса', () => {
    const one = brief(snowflake).starQuestions.map((q) => shape(q.question, snowflake));
    const two = new Set(brief(intouch).starQuestions.map((q) => shape(q.question, intouch)));
    expect(one).toHaveLength(10);
    expect(one.filter((question) => two.has(question))).toEqual([]);
  });

  it('и ни одного «Спросите сами»', () => {
    const one = brief(snowflake).counterQuestions.map((q) => shape(q, snowflake));
    const two = new Set(brief(intouch).counterQuestions.map((q) => shape(q, intouch)));
    expect(one.length).toBeGreaterThanOrEqual(5);
    expect(one.filter((question) => two.has(question))).toEqual([]);
  });

  it('вопросы Snowflake цитируют его требования и задачи', () => {
    const text = brief(snowflake)
      .starQuestions.map((q) => q.question)
      .join('\n');
    expect(text).toMatch(/AI infrastructure and LLMs/u);
    expect(text).toMatch(/managing managers/u);
    expect(text).toMatch(/architecture and design/u);
  });

  it('вопросы энергетика — о СЭС, а не о CI/CD', () => {
    const all = [
      ...brief(intouch).starQuestions.map((q) => q.question),
      ...brief(intouch).counterQuestions,
    ].join('\n');
    expect(all).toMatch(/СЭС/u);
    expect(all).not.toMatch(/CI\/CD|архитектур/iu);
  });

  it('без описания бриф честно помечен как общий', () => {
    const generic = generateInterviewPrepBrief({
      vacancy: { ...intouch, descriptionSummary: '' },
      facts: [],
    });
    expect(generic.fromDescription).toBe(0);
    expect(brief(snowflake).fromDescription).toBeGreaterThanOrEqual(8);
  });
});
