import { describe, expect, it } from 'vitest';
import { RESUME_EDIT_VARIANT_HINT, withoutWishRequest } from './resumeEditReply';

describe('withoutWishRequest (B786, приёмка 29.11)', () => {
  it('убирает просьбу сказать, что поправить: окна пожелания у k06 нет', () => {
    const message =
      'Правка формулировки по «Россети Цифра» готова ниже: там видно, что было и что станет. ' +
      'Она попадёт в резюме после «Применить»; если предложенный вариант не подходит, ' +
      'нажмите «Другой вариант» и скажите, что именно поправить.';
    const result = withoutWishRequest(message);
    expect(result).not.toMatch(/скажите|что именно поправить/u);
    expect(result).toContain('Правка формулировки по «Россети Цифра» готова ниже');
    expect(result).toContain(RESUME_EDIT_VARIANT_HINT);
  });

  it('не трогает реплику, где «Другой вариант» назван без просьбы', () => {
    const message =
      'Правка формулировки по «Россети Цифра» готова — она ниже, встанет в резюме после «Применить». ' +
      'Если предложенный текст не подходит, рядом есть «Другой вариант».';
    expect(withoutWishRequest(message)).toBe(message);
  });

  it('убирает просьбу написать пожелание и без названия кнопки', () => {
    const message =
      'Правка ниже, встанет в резюме после «Применить». Напишите, что изменить в формулировке, и я предложу другую.';
    const result = withoutWishRequest(message);
    expect(result).not.toMatch(/Напишите/u);
    expect(result).toBe(`Правка ниже, встанет в резюме после «Применить».\n\n${RESUME_EDIT_VARIANT_HINT}`);
  });

  it('вопрос кандидату без просьбы о пожелании остаётся', () => {
    const message = 'Правка ниже. Хотите после этого посмотреть, как резюме читается целиком?';
    expect(withoutWishRequest(message)).toBe(message);
  });
});
