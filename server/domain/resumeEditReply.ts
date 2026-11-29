/**
 * B786 (приёмка 29.11): под репликой стоит правка k06, у «Другой вариант» нет окна пожелания —
 * новый вариант готовится сразу. Просьба «скажите, что именно поправить» обещает то, чего на экране
 * нет, поэтому такое предложение заменяется подсказкой про кнопку.
 */
export const RESUME_EDIT_VARIANT_HINT = 'Если предложенный текст не подходит, рядом есть «Другой вариант».';
const APPLY_HINT = 'Она встанет в резюме после «Применить».';

const ASK_VERB =
  /(?<!\p{L})(?:скажите|напишите|уточните|опишите|расскажите|подскажите|сообщите|tell me|let me know)(?!\p{L})/iu;
const WISH_OBJECT = /поправ|измен|поменя|переписа|не так|не нрав|change|adjust|rewrite/iu;

const asksWish = (sentence: string): boolean => ASK_VERB.test(sentence) && WISH_OBJECT.test(sentence);

export function withoutWishRequest(message: string): string {
  const sentences = message.split(/(?<=[.!?…])(?=\s)|(?=\n)/u);
  const dropped = sentences.filter(asksWish);
  if (dropped.length === 0) return message;
  const kept = sentences.filter((sentence) => !asksWish(sentence)).join('').trim();
  const lostApply = dropped.some((s) => s.includes('Применить')) && !kept.includes('Применить');
  const hint = lostApply ? `${APPLY_HINT} ${RESUME_EDIT_VARIANT_HINT}` : RESUME_EDIT_VARIANT_HINT;
  return kept ? `${kept}\n\n${hint}` : hint;
}
