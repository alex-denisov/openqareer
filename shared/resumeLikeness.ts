/**
 * B809: посторонний документ (паспорт, реквизиты, квитанция) не должен
 * превращаться в профиль. Правило мягкое: резюме достаточно одной приметы —
 * раздела, периода работы или названия профессии.
 */
import { pdnTotal, redactPdn } from './pdnRedaction';

export const NOT_A_RESUME_MESSAGE =
  'Файл не похож на резюме: в нём нет опыта работы, навыков или образования. В профиль ничего не записано.';

const SECTION_HEADING =
  /^[ \t#*•|-]{0,20}(?:опыт(?:\s+работы)?|профессиональный\s+опыт|(?:ключевые\s+|технические\s+|профессиональные\s+)?навыки|компетенции|образование|высшее\s+образование|обо?\s+(?:о\s+)?себе|обо\s+мне|желаемая\s+должность|достижения|карьера|experience|work\s+experience|professional\s+experience|employment(?:\s+history)?|(?:top\s+|technical\s+)?skills|education|summary|about(?:\s+me)?|profile)(?![\p{L}])/imu;

const EXPERIENCE_HEADING =
  /^[ \t#*•|-]{0,20}(?:опыт(?:\s+работы)?|профессиональный\s+опыт|образование|experience|work\s+experience|professional\s+experience|employment(?:\s+history)?|education)(?![\p{L}])/imu;

const WORK_PERIOD =
  /(?:19|20)\d{2}[ \t]{0,5}(?:г\.?[ \t]{0,5})?[—–-][ \t]{0,5}(?:(?:\p{L}{1,20}\.?[ \t]{1,5}|\d{1,2}[./])?(?:19|20)\d{2}|наст|н\.\s?в|по\s{1,3}наст|present|current|сейчас)|(?<![\p{L}])с[ \t]{1,5}(?:\p{L}{1,20}[ \t]{1,5})?(?:19|20)\d{2}[ \t]{1,5}(?:года?|г\.)/iu;

const PROFESSION =
  /(?<![\p{L}])(?:менеджер|руководител|директор|разработчик|инженер|аналитик|дизайнер|консультант|специалист|программист|бухгалтер|маркетолог|юрист|учител|преподавател|врач|педагог|owner|тестировщик|архитектор|manager|developer|engineer|analyst|designer|director|consultant|lead|head\s+of|c[eotpfi]o(?![\p{L}]))/iu;

/** Столько реквизитов в документе без опыта и образования — это не резюме. */
const PDN_DOCUMENT_THRESHOLD = 2;

export function looksLikeResume(text: string): boolean {
  const { text: clean, counts } = redactPdn(text);
  const career = EXPERIENCE_HEADING.test(clean) || WORK_PERIOD.test(clean);
  if (pdnTotal(counts) >= PDN_DOCUMENT_THRESHOLD) return career;
  return career || SECTION_HEADING.test(clean) || PROFESSION.test(clean);
}
