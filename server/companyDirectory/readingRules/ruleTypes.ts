import { z } from 'zod';
import { rootDomain } from '../../vacancies/companyDirectorySources';

/**
 * B817 stage 4: a reading rule is DATA that says where a company's vacancies
 * come from. Three kinds: a JSON address with field paths, a list page with a
 * link template, a sitemap. No regular expressions, no code and no scripts: a
 * model may propose a rule, the platform's own code executes it.
 */
const FIELD_PATH = /^[A-Za-z0-9_$-]+(\.[A-Za-z0-9_$-]+)*$/;
const path = z.string().min(1).max(120).regex(FIELD_PATH);
const address = z.string().trim().url().max(500);
const words = z.string().trim().min(1).max(200);

export const jsonRuleSchema = z
  .object({
    kind: z.literal('json'),
    requestUrl: address,
    /** Where the array of vacancies lies; empty means the answer itself is the array. */
    itemsPath: z
      .string()
      .max(120)
      .regex(/^([A-Za-z0-9_$-]+(\.[A-Za-z0-9_$-]+)*)?$/),
    title: path,
    id: path.optional(),
    url: path.optional(),
    /** `{id}` is replaced by the id field; used when the answer carries no link. */
    urlTemplate: z.string().trim().max(500).includes('{id}').optional(),
    location: path.optional(),
  })
  .strict()
  .refine((rule) => Boolean(rule.url) || (Boolean(rule.urlTemplate) && Boolean(rule.id)), {
    message: 'a link path, or a template with an id path, is required',
  });

export const htmlListRuleSchema = z
  .object({
    kind: z.literal('html_list'),
    pageUrl: address,
    /** A path (`/vacancies/`) or full address start that every vacancy link begins with. */
    hrefPrefix: words,
    hrefExcludes: z.array(words).max(5).default([]),
    titleFrom: z.enum(['text', 'title_attr']).default('text'),
  })
  .strict();

export const sitemapRuleSchema = z
  .object({
    kind: z.literal('sitemap'),
    sitemapUrl: address,
    urlIncludes: words,
    /** `slug`: the title is read off the address; `page`: from the page's JobPosting markup or heading. */
    titleFrom: z.enum(['slug', 'page']).default('slug'),
  })
  .strict();

export const readingRuleSchema = z.union([jsonRuleSchema, htmlListRuleSchema, sitemapRuleSchema]);

export type JsonRule = z.infer<typeof jsonRuleSchema>;
export type HtmlListRule = z.infer<typeof htmlListRuleSchema>;
export type SitemapRule = z.infer<typeof sitemapRuleSchema>;
export type ReadingRule = z.infer<typeof readingRuleSchema>;

export function parseRule(raw: unknown): ReadingRule | null {
  const parsed = readingRuleSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function ruleAddress(rule: ReadingRule): string {
  return rule.kind === 'json'
    ? rule.requestUrl
    : rule.kind === 'html_list'
      ? rule.pageUrl
      : rule.sitemapUrl;
}

function hostOf(value: string): string {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * A rule may read only the company's own domain: a page text must never be able
 * to point the platform at somebody else's server. Returns a reason or null.
 */
export function ruleHostProblem(rule: ReadingRule, linkUrl: string): string | null {
  const own = rootDomain(hostOf(linkUrl));
  const target = hostOf(ruleAddress(rule));
  if (!own || !target) return 'Адрес правила не читается.';
  if (rootDomain(target) !== own) return 'Правило ведёт на чужой сайт, такое не принимается.';
  if (rule.kind === 'html_list' && /^https?:/i.test(rule.hrefPrefix)) {
    return rootDomain(hostOf(rule.hrefPrefix)) === own
      ? null
      : 'Ссылки вакансий ведут на чужой сайт.';
  }
  return null;
}

const shortAddress = (value: string): string => {
  try {
    const url = new URL(value);
    return `${url.hostname}${url.pathname === '/' ? '' : url.pathname}`;
  } catch {
    return value;
  }
};

/** The rule in plain words for the owner's card. */
export function describeRule(rule: ReadingRule): string {
  if (rule.kind === 'json') {
    const where = rule.itemsPath ? `в поле «${rule.itemsPath}»` : 'в самом ответе';
    return (
      `Список вакансий берётся из служебного адреса ${shortAddress(rule.requestUrl)}: он лежит ${where}, ` +
      `название — поле «${rule.title}»` +
      (rule.url
        ? `, ссылка — поле «${rule.url}».`
        : `, ссылка собирается по шаблону ${rule.urlTemplate}.`)
    );
  }
  if (rule.kind === 'html_list') {
    return (
      `Вакансии берутся прямо со страницы ${shortAddress(rule.pageUrl)}: любая ссылка, начинающаяся с «${rule.hrefPrefix}», ` +
      `считается вакансией, ${rule.titleFrom === 'text' ? 'её текст' : 'её подсказка'} — названием.`
    );
  }
  return (
    `Вакансии берутся из карты сайта ${shortAddress(rule.sitemapUrl)}: адреса со словом «${rule.urlIncludes}», ` +
    (rule.titleFrom === 'slug'
      ? 'название читается из самого адреса.'
      : 'название читается со страницы вакансии.')
  );
}
