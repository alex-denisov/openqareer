/**
 * Город проживания — только из шапки резюме (B811). Город работодателя или вуза не
 * источник: раньше «London» из места работы становился городом кандидата.
 */
const BODY_HEADING =
  /^(?:experience|work experience|professional experience|опыт работы|education|образование|высшее образование)(?![\p{L}])/iu;
const LABELED =
  /(?:Проживает|Город(?: проживания)?|Локация|Место жительства|Location|City)\s*:\s*([^\n|•·]+)/iu;
const CITIES = new Set([
  'москва',
  'санкт-петербург',
  'минск',
  'алматы',
  'екатеринбург',
  'новосибирск',
  'тбилиси',
  'ереван',
  'берлин',
  'london',
  'berlin',
  'dubai',
  'cyprus',
  'amsterdam',
]);
const CONTACT = /@|\+?\d[\d\s()-]{8,}\d/u;
const HEAD_LINES = 40;

function headerLines(text: string): string[] {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const body = lines.findIndex((line) => BODY_HEADING.test(line));
  return lines.slice(0, body < 0 ? HEAD_LINES : Math.min(body, HEAD_LINES));
}

/** Город отдельной частью строки: первой или рядом с почтой и телефоном. */
function cityPart(line: string): string | undefined {
  const parts = line.split(/[|•·,;]|\s[-—–]\s/u).map((part) => part.trim());
  const candidates = CONTACT.test(line) ? parts : parts.slice(0, 1);
  return candidates.find((part) => CITIES.has(part.toLowerCase()));
}

export function residenceFromResume(text: string): string | undefined {
  const lines = headerLines(text);
  for (const line of lines) {
    const labeled = LABELED.exec(line)?.[1]?.trim();
    if (labeled) return labeled;
  }
  return lines.map(cityPart).find(Boolean);
}
