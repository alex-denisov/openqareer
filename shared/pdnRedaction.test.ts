import { describe, expect, it } from 'vitest';
import { looksLikeResume } from './resumeLikeness';
import { containsPdn, redactPdn, scrubPdnDeep } from './pdnRedaction';

// Все образцы синтетические: ни одно значение не принадлежит живому человеку.
const SAMPLES: ReadonlyArray<readonly [string, string]> = [
  ['passport', 'Паспорт: 45 12 345678'],
  ['passport', 'Паспорт серия 4512 номер 345678'],
  ['passport', 'Серия: 4512'],
  ['passport', 'Код подразделения: 770-001'],
  ['passport', 'Кем выдан: ОВД Тестового района г. Москвы'],
  ['passport', 'Passport No. 751234567'],
  ['bank_account', 'Расчётный счёт 40817810000000000001'],
  ['bank_account', 'р/с 4081 7810 0000 0000 0001'],
  ['bank_account', '40817810000000000001'],
  ['bank_account', 'Корр. счет: 30101810400000000225'],
  ['card', 'Карта 4111 1111 1111 1111'],
  ['card', '5555555555554444'],
  ['iban', 'IBAN DE89 3704 0044 0532 0130 00'],
  ['bik', 'БИК 044525225'],
  ['inn', 'ИНН: 500100732259'],
  ['company_requisite', 'КПП 773601001'],
  ['company_requisite', 'ОГРН 1027700132195'],
  ['snils', 'СНИЛС 112-233-445 95'],
  ['snils', '112-233-445 95'],
  ['address', 'Адрес регистрации: г. Тестовск, ул. Примерная, д. 1, кв. 2'],
  ['address', 'Зарегистрирован по адресу: Тестовск, Примерная 1'],
  ['address', '101000, Москва, ул. Примерная, д. 5, кв. 12'],
  ['address', 'Место рождения: гор. Тестовск'],
  ['address', 'Адрес постоянной регистрации: Тестовск, Примерная 1'],
  ['address', 'Зарегистрирован: г. Тестовск'],
  ['address', 'ул Примерная д 1 кв 2'],
  ['address', 'ул. Примерная, 1-2'],
  ['passport', 'Пасп. 4512 345678'],
  ['passport', 'Паспорт РФ / 4512 / 345678'],
  ['passport', 'Документ, удостоверяющий личность: 4512 345678'],
  ['card', 'Карта 4111\u00a01111\u00a01111\u00a01111'],
  ['card', '4111.1111.1111.1111'],
  ['card', '3782 822463 10005'],
  ['bank_account', 'Счёт 40817-810-0-0000-0000001'],
  ['bik', 'БИК банка получателя: 044525225'],
  ['inn', 'ИНН физического лица: 500100732259'],
  ['inn', 'ИНН 5001 0073 2259'],
  ['snils', '112 233 445 95'],
  ['snils', '112.233.445–95'],
];

describe('redactPdn', () => {
  it.each(SAMPLES)('%s: строка «%s» не остаётся в тексте', (kind, line) => {
    const result = redactPdn(`Опыт работы\n${line}\nМенеджер продукта`);
    expect(result.text).toBe('Опыт работы\nМенеджер продукта');
    expect(result.counts[kind as keyof typeof result.counts]).toBeGreaterThan(0);
  });

  it('убирает значение, перенесённое на следующую строку', () => {
    const result = redactPdn(
      'Адрес регистрации:\nТестовск, Примерная 1\nИНН\n500100732259\nНавыки',
    );
    expect(result.text).toBe('Навыки');
  });

  it('пустая строка после подписи не спасает значение, а раздел не теряется', () => {
    expect(redactPdn('ИНН\n\n500100732259\nНавыки').text).toBe('\nНавыки');
    expect(redactPdn('Паспорт\nОпыт работы').text).toBe('Опыт работы');
  });

  it('убирает многострочный адрес', () => {
    const block = 'Адрес регистрации:\n101000, Тестовск\nул. Примерная, д. 1\nНавыки';
    expect(redactPdn(block).text).toBe('Навыки');
  });

  it('из длинной строки убирает только кусок с реквизитом', () => {
    const line = `${'Проекты и результаты. '.repeat(40)}БИК 044525225 ${'Команда продукта. '.repeat(40)}`;
    const result = redactPdn(line);
    expect(result.text).not.toContain('044525225');
    expect(result.text).toContain('Команда продукта.');
  });

  it.each([
    `ИНН\n${'1'.repeat(100_000)}x`,
    `выдан ${'а'.repeat(100_000)}`,
    `${' '.repeat(100_000)}x`,
    `${'\n'.repeat(100_000)}x`,
    `Паспорт ${'1 '.repeat(50_000)}`,
    `адрес регистрации ${'ул '.repeat(30_000)}`,
  ])('враждебный ввод разбирается быстро (%#)', (input) => {
    const startedAt = performance.now();
    redactPdn(input);
    looksLikeResume(input);
    expect(performance.now() - startedAt).toBeLessThan(4_000);
  });

  it('убирает все строки паспортного блока', () => {
    const block = 'Паспортные данные\n4512 345678\nДата выдачи: 01.02.2010\nНавыки\nSQL';
    expect(redactPdn(block).text).toBe('Навыки\nSQL');
  });

  it.each([
    '+7 (900) 000-00-00',
    '2015-2018 2018-2020',
    'Паспорт проекта и дорожная карта',
    'Проверка ИНН контрагентов по API ФНС',
    'Сертификат выдан PMI, дата выдачи 2020',
    'Проживает: Москва',
    'Паспорт проекта согласован, бюджет 150000000',
    'Passport.js, нагрузка 500000+ запросов',
    'Серия 2020 2021 годов закрыта',
    'Расчётный счёт клиентов открыт для 12000000 человек',
    'Место регистрации событий перенесено в Kafka',
    'Address verification: registration address check for banks',
    'Выручка 1 200 000 000 рублей за 2023 год',
    'Серия A: привлёк 12 000 000 долларов',
    'https://www.linkedin.com/in/test-4111111111111111',
  ])('оставляет обычную строку резюме «%s»', (line) => {
    expect(redactPdn(line)).toEqual({ text: line, counts: {} });
  });

  it('containsPdn узнаёт реквизит и длинное число в навыке', () => {
    expect(containsPdn('БИК 044525225')).toBe(true);
    expect(containsPdn('SQL')).toBe(false);
  });

  it('scrubPdnDeep чистит все строки объекта и не меняет исходный', () => {
    const source = { about: 'Аналитик\nСНИЛС 112-233-445 95', skills: ['SQL', 'БИК 044525225'] };
    expect(scrubPdnDeep(source)).toEqual({ about: 'Аналитик', skills: ['SQL'] });
    expect(source.skills[1]).toBe('БИК 044525225');
  });
});
