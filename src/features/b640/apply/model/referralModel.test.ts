import { describe, expect, it } from 'vitest';
import type { ConnectionCirclePath } from '../../../vacancies/vacancyLetterApi';
import { recipientOptions } from './applyModel';
import {
  chainNames,
  crossedNote,
  dativeFullRu,
  dativeGivenRu,
  instrumentalGivenRu,
  referralLabel,
  referralPicks,
} from './referralModel';

const me = { id: 'me', fullName: 'Марина Соколова', roleTitle: null, companyName: null };
const igor = { id: 'igor', fullName: 'Игорь Шаталов', roleTitle: 'CTO', companyName: 'Финтех Лаб' };
const anna = {
  id: 'rec1',
  fullName: 'Анна Ветрова',
  roleTitle: 'Рекрутёр',
  companyName: 'Гринкод',
};

const viaIgor: ConnectionCirclePath = {
  id: 'circle-2:igor:rec1',
  circle: 2,
  path: [me, igor, anna],
  recipient: anna,
  evidence: [
    'работали вместе в «Финтех Лаб», 2021–2023',
    'Связь с адресатом указана в источнике контакта.',
  ],
  strength: 'strong',
  source: 'manual',
  nextStep: 'ask_for_introduction',
  contactId: 'igor',
};
const igorAtCompany: ConnectionCirclePath = {
  id: 'circle-1:contact:igor',
  circle: 1,
  path: [me, igor],
  recipient: igor,
  evidence: ['Контакт из импортированного списка LinkedIn'],
  strength: 'weak',
  source: 'linkedin_import',
  nextStep: 'write_known_contact',
  contactId: 'igor',
};

describe('B808: склонение имён для «Кому»', () => {
  it('дательный и творительный имени, не кириллица — как есть', () => {
    expect(dativeGivenRu('Анна Ветрова')).toBe('Анне');
    expect(dativeGivenRu('Игорь Шаталов')).toBe('Игорю');
    expect(dativeGivenRu('Мария Ли')).toBe('Марии');
    expect(instrumentalGivenRu('Анна Ветрова')).toBe('Анной');
    expect(instrumentalGivenRu('Мария Ли')).toBe('Марией');
    expect(instrumentalGivenRu('Игорь')).toBe('Игорем');
    expect(instrumentalGivenRu('Иван')).toBe('Иваном');
    expect(instrumentalGivenRu('Никита')).toBe('Никитой');
    expect(instrumentalGivenRu('John Smith')).toBe('John');
    expect(dativeFullRu('Игорь Шаталов')).toBe('Игорю Шаталову');
    expect(dativeFullRu('Анна Ветрова')).toBe('Анне Ветровой');
    expect(dativeFullRu('John Smith')).toBe('John Smith');
  });
});

describe('B808: варианты письма через знакомого', () => {
  it('знакомый знает рекрутёра: две просьбы, как в макете o02g', () => {
    const picks = referralPicks(viaIgor);
    expect(picks.map(referralLabel)).toEqual([
      'Игорю Шаталову — попросить познакомить с Анной',
      'Игорю Шаталову — рекомендовать вас Анне',
    ]);
    expect(picks.map((pick) => pick.kind)).toEqual(['ask_introduction', 'known_contact']);
    expect(chainNames(picks[0]!)).toEqual(['Вы', 'Игорь Шаталов', 'Анна Ветрова']);
    expect(crossedNote(viaIgor, picks[0]!)).toBe(
      'Игорь Шаталов: работали вместе в «Финтех Лаб», 2021–2023.',
    );
  });

  it('знакомый в самой компании: одна просьба порекомендовать, служебной записи в подсказке нет', () => {
    const [pick] = referralPicks(igorAtCompany);
    expect(referralLabel(pick!)).toBe('Игорю Шаталову — рекомендовать вас');
    expect(chainNames(pick!)).toEqual(['Вы', 'Игорь Шаталов']);
    expect(crossedNote(igorAtCompany, pick!)).toBeNull();
  });

  it('путь без контакта кандидата и холодный — не письмо знакомому', () => {
    expect(referralPicks({ ...viaIgor, contactId: undefined })).toEqual([]);
    expect(referralPicks({ ...igorAtCompany, circle: 3 })).toEqual([]);
  });

  it('«Кому» несёт работодателя и обе просьбы со своим значением', () => {
    const options = recipientOptions(
      [{ circle: 2, state: 'available', message: '', paths: [viaIgor] }],
      'hh.ru',
    );
    expect(options.map((option) => option.value)).toEqual([
      'cold',
      'circle-2:igor:rec1|ask_introduction',
      'circle-2:igor:rec1|known_contact',
    ]);
    expect(options[1]?.referral?.contactId).toBe('igor');
  });
});
