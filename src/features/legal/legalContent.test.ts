import { describe, expect, it } from 'vitest';
import {
  LEGAL_CONTENT,
  LEGAL_OPERATOR,
  OWNER_MARK,
  OWNER_MARKERS_HEADING,
  type LegalBlock,
} from './legalContent';
import {
  LEGAL_DOCS,
  LEGAL_DOC_SLUGS,
  LEGAL_PACK_VERSION_ID,
  legalDocMeta,
  legalPath,
  legalSlugFromPath,
} from '../../../shared/legalRegistry';

/**
 * B173 — a legal document that claims something the product does not do is
 * worse than no document. The owner's instruction is explicit: do not lean on
 * "data never reaches an LLM", and do not promise employment.
 */
const FORBIDDEN = [
  'не передаём данные третьим лицам',
  'не передаем данные третьим лицам',
  'данные не передаются третьим лицам',
  'гарантируем трудоустройство',
  'гарантирует трудоустройство',
  'не используем llm',
  'не используются llm',
  'данные не покидают',
  'персональные данные не обрабатываются',
];

function plainText(slug: (typeof LEGAL_DOC_SLUGS)[number]): string {
  return LEGAL_CONTENT[slug]
    .flatMap((section) => [section.heading, ...section.blocks.flatMap(blockText)])
    .join('\n')
    .toLowerCase();
}

function blockText(block: LegalBlock): string[] {
  if (block.kind === 'paragraph') return [block.text];
  if (block.kind === 'list') return [...block.items];
  return [block.head[0], block.head[1], ...block.rows.flatMap((row) => [row[0], row[1]])];
}

describe('published legal pack', () => {
  it('publishes a document for every registered slug', () => {
    expect(LEGAL_DOCS.map((doc) => doc.slug)).toEqual([...LEGAL_DOC_SLUGS]);
    for (const slug of LEGAL_DOC_SLUGS) {
      expect(LEGAL_CONTENT[slug].length).toBeGreaterThan(0);
    }
  });

  it('never claims something the product does not do', () => {
    for (const slug of LEGAL_DOC_SLUGS) {
      const text = plainText(slug);
      for (const claim of FORBIDDEN) {
        expect(text, `${slug} must not claim «${claim}»`).not.toContain(claim);
      }
    }
  });

  it('describes the interview recordings the way the code handles them (edition 1.4)', () => {
    const terms = plainText('terms');
    const privacy = plainText('privacy');

    expect(terms).not.toContain('доступны только пользователю');
    expect(terms).toContain('разбор строятся автоматически');
    expect(terms).toContain('передаёт технологическим провайдерам обработки текста');
    expect(privacy).not.toContain('провайдер не хранит переданный звук');
    expect(privacy).not.toContain('провайдер не хранит эти данные');
    expect(privacy).not.toContain('без хранения данных у провайдера');
    expect(privacy).toContain('в объёме текста расшифровки разговора');
    expect(privacy).toContain('оператор не обещает, что провайдер не хранит этот текст');
  });

  it('describes speaker labelling of uploaded files the way the code does it (edition 1.5)', () => {
    const terms = plainText('terms');
    const privacy = plainText('privacy');

    expect(terms).toContain('автоматически размечает двумя номерами говорящих');
    expect(terms).toContain('рассчитана на разговор двух человек');
    expect(terms).toContain('отдельные реплики сервис исправить не позволяет');
    expect(terms).toContain('разбор может быть построен и по неразмеченной расшифровке');
    expect(terms).not.toContain('проверяет её перед использованием');
    expect(privacy).not.toContain('голоса различаются только по источнику');
    expect(privacy).toContain('звук для разметки не используется');
    expect(privacy).toContain('для разметки говорящих и подготовки разбора');
    expect(privacy).toContain('контрольная сумма расшифровки');
    expect(plainText('disclaimer')).toContain('разметка говорящих');
  });

  it('does not claim biometrics, and rests on the three grounds the product can name', () => {
    const privacy = plainText('privacy');

    expect(privacy).not.toContain('биометрические персональные данные оператор');
    expect(privacy).toContain('пункт 1 части 1 статьи 6');
    expect(privacy).toContain('пункт 5 части 1 статьи 6');
    expect(privacy).toContain('пункт 2 части 1 статьи 6');
  });

  it('carries the registry number and the Roskomnadzor decision (B830)', () => {
    const privacy = plainText('privacy');

    expect(privacy).toContain(LEGAL_OPERATOR.registryNumber);
    expect(privacy).toContain('приказ № 388 от 21.07.2026');
    expect(privacy).toContain('01.12.2026');
    expect(privacy).not.toMatch(/когда оно требуется/);
  });

  it('lists the same countries, recipients and data in the policy and the consent', () => {
    for (const slug of ['privacy', 'consent'] as const) {
      const text = plainText(slug);
      for (const part of ['сша', 'германия', 'оаэ', 'китай', 'нидерланды']) {
        expect(text, `${slug}: ${part}`).toContain(part);
      }
      for (const name of ['openrouter', 'resend', 'google', 'openai', 'telegram']) {
        expect(text, `${slug}: ${name}`).toContain(name);
      }
    }
    expect(plainText('consent')).toContain('данные собеседников');
    expect(plainText('consent')).toContain('текст расшифровки');
  });

  it('never names the hosting provider or other internal infrastructure', () => {
    for (const slug of LEGAL_DOC_SLUGS) {
      const text = plainText(slug);
      for (const secret of ['hostkey', 'sing-box', 'sqlite', 'eterapy']) {
        expect(text, `${slug}: ${secret}`).not.toContain(secret);
      }
    }
    expect(plainText('privacy')).toContain('провайдер хостинга');
  });

  it('keeps the address out of everything but the consent text', () => {
    for (const slug of ['terms', 'privacy', 'disclaimer'] as const) {
      expect(plainText(slug)).not.toContain('хлебозаводская');
      expect(plainText(slug)).not.toContain('кв. 135');
    }
    expect(plainText('consent')).toContain(LEGAL_OPERATOR.address.toLowerCase());
  });

  it('answers requests on the statutory terms and describes localisation', () => {
    const privacy = plainText('privacy');

    expect(privacy).toContain('10 рабочих дней');
    expect(privacy).toContain('часть 5 статьи 18');
    expect(plainText('consent')).toContain('не более 30 дней');
  });

  it('states one rule for special categories in both documents', () => {
    expect(plainText('privacy')).toContain('не запрашивает специальные категории');
    expect(plainText('consent')).toContain('сервис не запрашивает сведения о здоровье');
  });

  it('keeps every owner mark in one closing list of the policy', () => {
    const sections = LEGAL_CONTENT.privacy;
    const last = sections[sections.length - 1]!;

    expect(last.heading).toBe(OWNER_MARKERS_HEADING);
    for (const slug of LEGAL_DOC_SLUGS) {
      const body = LEGAL_CONTENT[slug]
        .filter((section) => section !== last)
        .flatMap((section) => section.blocks.flatMap(blockText))
        .join('\n');
      expect(body, slug).not.toContain(OWNER_MARK);
    }
    const marks = last.blocks.flatMap(blockText).filter((line) => line.includes(OWNER_MARK));
    expect(marks.length).toBe(4);
  });

  it('writes without long dashes and without source hints to the candidate', () => {
    for (const slug of LEGAL_DOC_SLUGS) {
      const text = plainText(slug);
      expect(text, slug).not.toContain('—');
      expect(text, slug).not.toContain('с ваших слов');
      expect(text, slug).not.toContain('из hh.ru');
    }
  });

  it('names the operator and the contact address in the personal-data policy', () => {
    const text = plainText('privacy');

    expect(text).toContain(LEGAL_OPERATOR.inn);
    expect(text).toContain(LEGAL_OPERATOR.ogrnip);
    expect(text).toContain(LEGAL_OPERATOR.privacyEmail);
  });

  it('states the retention periods rather than leaving them open', () => {
    const retention = LEGAL_CONTENT.privacy.find((section) => section.heading.includes('хранения'));

    expect(retention?.blocks.some((block) => block.kind === 'table')).toBe(true);
  });

  it('says plainly that the product does not guarantee a job', () => {
    expect(plainText('disclaimer')).toContain('не гарантирует');
    expect(plainText('disclaimer')).toContain('кадровым агентством');
  });

  it('carries the age boundary the owner set', () => {
    expect(plainText('terms')).toContain('16 лет');
  });

  it('routes only its own published slugs', () => {
    expect(legalSlugFromPath('/legal/privacy')).toBe('privacy');
    expect(legalSlugFromPath('/legal/privacy/')).toBe('privacy');
    expect(legalSlugFromPath('/legal/offer')).toBeUndefined();
    expect(legalSlugFromPath('/legal')).toBeUndefined();
    expect(legalSlugFromPath('/app')).toBeUndefined();
  });

  it('binds a consent record to one exact published text', () => {
    expect(LEGAL_PACK_VERSION_ID).toMatch(/^legal-v\d+\.\d+-\d{4}-\d{2}-\d{2}$/);
  });

  it('addresses every document by its own published path', () => {
    for (const slug of LEGAL_DOC_SLUGS) {
      expect(legalPath(slug)).toBe(`/legal/${slug}`);
      expect(legalSlugFromPath(legalPath(slug))).toBe(slug);
      expect(legalDocMeta(slug).title.length).toBeGreaterThan(0);
      expect(legalDocMeta(slug).description.length).toBeGreaterThan(0);
    }
  });
});
