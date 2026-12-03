import { legalPath } from '../../shared/legalRegistry';

/** Письма уходят с адреса сайта, поэтому ссылка на политику не зависит от окружения. */
const POLICY_URL = `https://openqareer.com${legalPath('privacy')}`;
const LABEL = 'Политика обработки персональных данных';

export function privacyFooterText(): string {
  return `${LABEL}: ${POLICY_URL}`;
}

export function privacyFooterHtml(): string {
  return `<p style="margin:12px 0 0;color:#60736e;font-size:13px;line-height:1.5"><a href="${POLICY_URL}" style="color:#2f6f62">${LABEL}</a></p>`;
}
