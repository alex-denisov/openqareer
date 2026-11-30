import { describe, expect, it } from 'vitest';
import { vacancyBrief } from './vacancyBrief';

describe('краткое содержание вакансии (B791)', () => {
  it('разделы с маркерами: пункты её же словами, подзаголовок и условия не попадают', () => {
    const brief = vacancyBrief(
      'О компании\nПлатёжный сервис.\nОбязанности:\nУправление\n- Вести команду;\n- Планировать бюджет.\nТребования:\n- Опыт от 5 лет\n- Go, PostgreSQL\nУсловия:\n- ДМС',
    );
    expect(brief?.duties).toEqual(['Вести команду', 'Планировать бюджет']);
    expect(brief?.requirements).toEqual(['Опыт от 5 лет', 'Go, PostgreSQL']);
    expect(brief?.conditions).toEqual(['ДМС']);
  });

  it('пожелания названы отдельно: по разделу и по самой строке (B794)', () => {
    const brief = vacancyBrief(
      'Требования:\n- Опыт от 5 лет\n- Go, PostgreSQL\n- Управление бюджетом\n- Опыт работы в розничных сетях является преимуществом\nБудет плюсом:\n- Опыт в HealthTech;\n- Знание **Kafka**.\nУсловия:\n- ДМС',
    );
    expect(brief?.wishes).toEqual([
      'Опыт работы в розничных сетях является преимуществом',
      'Опыт в HealthTech',
      'Знание Kafka',
    ]);
    expect(brief?.requirements).toEqual(expect.arrayContaining([...(brief?.wishes ?? [])]));
  });

  it('«преимуществом» над единственным списком — это требования', () => {
    const brief = vacancyBrief(
      'Что будет вашим преимуществом:\n- Опыт управления командой разработки\n- Знание PostgreSQL и Go в продакшене\n- Опыт построения процессов поставки',
    );
    expect(brief?.wishes).toBeUndefined();
  });

  it('HTML и заголовок, где раздел назван внутри строки', () => {
    const brief = vacancyBrief(
      '<p><strong>Role And Responsibilities</strong></p><ul><li>Lead the platform team.</li></ul><p>Show us what you have (aka requirements)</p><ul><li>10+ years in engineering</li></ul>',
    );
    expect(brief?.duties).toEqual(['Lead the platform team']);
    expect(brief?.requirements).toEqual(['10+ years in engineering']);
  });

  it('всё одной строкой: «Обязанности: …; … Требования: …»', () => {
    const brief = vacancyBrief(
      'Ищем руководителя. Обязанности: вести команду; нанимать людей. Требования: опыт от 5 лет; Go.',
    );
    expect(brief?.duties).toEqual(['вести команду', 'нанимать людей']);
    expect(brief?.requirements).toEqual(['опыт от 5 лет', 'Go']);
  });

  it('B800: условия по-английски и одной строкой, «о компании» в условия не попадает', () => {
    const brief = vacancyBrief(
      'What you will do:\n- Lead teams\nWhat we offer:\n- Remote work\n- Equity\nAbout us:\n- Founded in 2010',
    );
    expect(brief?.conditions).toEqual(['Remote work', 'Equity']);
    const values = vacancyBrief(
      'Требования:\n- Go\nУсловия:\nГрафик: 5/2\nБонусы по итогам года\n- ДМС',
    );
    expect(values?.conditions).toEqual(['График: 5/2', 'Бонусы по итогам года', 'ДМС']);
    const inline = vacancyBrief('Обязанности: вести команду; нанимать. Условия: ДМС; гибрид.');
    expect(inline?.conditions).toEqual(['ДМС', 'гибрид']);
  });

  it('разделов нет — первые предложения целиком', () => {
    const text = 'Развиваем платёжную платформу для малого бизнеса. '.repeat(10);
    const brief = vacancyBrief(text);
    expect(brief?.duties).toEqual([]);
    expect(brief!.opening.length).toBeLessThanOrEqual(280);
    expect(brief!.opening.endsWith('.')).toBe(true);
    expect(text.startsWith(brief!.opening)).toBe(true);
  });

  it('пусто и строка «Должность — Компания — Город» — нет содержания', () => {
    expect(vacancyBrief('')).toBeUndefined();
    expect(
      vacancyBrief('Head of Operations — Eden Rose — Abu Dhabi, United Arab Emirates'),
    ).toBeUndefined();
  });
});
