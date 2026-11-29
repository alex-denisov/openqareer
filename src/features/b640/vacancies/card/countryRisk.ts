import { parseRemoteScope, REMOTE_SCOPE_BLOCKS } from '../../../../../shared/remoteScope';

/** Регион и страна кандидатов платформы: удалёнку меряем от России. */
const HOME_REGION = 'ru';
const HOME_COUNTRY = 'RU';
const HOME_COUNTRY_NAME = 'Россия';

/**
 * v04f: удалёнка открыта блоком стран (EMEA, СНГ), в который Россия входит,
 * но саму Россию текст не называет — первым делом стоит проверить страну.
 */
export function countryRiskText(stored: string | undefined): string | undefined {
  const scope = parseRemoteScope(stored);
  if (!scope || scope.kind === 'global') return undefined;
  if (scope.areas.includes(HOME_COUNTRY)) return undefined;
  const blocks = scope.areas
    .map((area) => REMOTE_SCOPE_BLOCKS[area])
    .filter((block) => block?.regions.includes(HOME_REGION));
  if (blocks.length === 0) return undefined;
  const labels = blocks.map((block) => block.label).join(', ');
  return `Сначала проверьте страну: удалённо только из ${labels}, ${HOME_COUNTRY_NAME} в тексте не названа.`;
}
