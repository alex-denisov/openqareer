import { describe, expect, it, vi } from 'vitest';
import type { BulletTranslationRequest } from './experienceBulletLanguage';
import { quantitiesOf } from './resumeTranslationCheck';
import { translateDocument, translatedDocument } from './resumeTranslation';
import type { ResumeDocument } from './resumeStudioTypes';

/**
 * B785, возврат с приёмки (Wildberries 40247): русский лист обязан нести каждый факт английского —
 * должность, все пункты, все числа — и быть русским целиком, «О себе» тоже.
 */
const item = (value: string) => ({ value, memoryId: 'm', sourceMessageIds: [], reviewFlags: [] });
const place = (id: string, title: string, employer: string, bullets: readonly string[]) => ({
  id,
  title: item(title),
  employer: item(employer),
  location: item('Remote'),
  bullets: bullets.map(item),
});

const ABOUT = [
  'I build, scale, and transform technology organizations that drive bottom-line revenue — not just support the business.',
  'Over 15+ years, I have led IT, Cloud Infrastructure, SaaS, and Technical Operations across global markets.',
  'My core expertise lies in combining P&L ownership and executive leadership with hands-on AI-native capabilities — turning underperforming tech divisions into high-margin, scalable service engines without corporate bureaucracy.',
  '$100M Exit: Co-Founded & scaled Fishance Berhad (Malaysia) from $73K seed to $50M+ annual revenue and a $100M acquisition by a strategic investor.',
  'Built end-to-end tech & operations across 35 aquafarms and a feed plant and a 10+ nationality team.',
];

const OPTILAB = [
  'Founded an independent AI & Tech advisory practice focused on enterprise process automation and multi-agent system deployment.',
  'Architected multi-agent AI pipelines (n8n, ComfyUI, LLM agents) for automated document processing, intelligent support workflows, and content automation.',
  'Designed, built, and launched eterapy.com - an end-to-end AI-driven SaaS platform featuring web, mobile, Telegram Mini App, and automated payment gateways.',
  'Learned to create and use MCP and designed an LLM Gateway architecture using e-therapy as an example.',
  'Advised clients on AI adoption strategy and automation roadmaps.',
];
const ROSSETI = [
  'Grew annual revenue from 230 to 920 million rubles (+300%).',
  'Improved profitability from 16% to 40% through process automation and cost optimization.',
];

const english = {
  targetRole: 'Head of Customer Support',
  contact: { fullName: 'Alexey Denisov', location: null, links: [] },
  about: ABOUT.join(' '),
  experience: [
    place('optilab', 'Independent AI Consultant & Solutions Architect', 'OptiLab AI', OPTILAB),
    place('rosseti', 'VP of Technology & IT Operations', 'Rosseti Digital', ROSSETI),
    place('vk', 'Head of Technical Support and Internal Services', 'VK (VK Tech)', [
      'Increased CSAT from 25% to 85%.',
    ]),
    place('kaspersky', 'Premium Support Lead', 'Kaspersky', [
      'Reduced incident resolution time by 40% through structured coordination of L1, L2, and application support teams (20+ engineers).',
    ]),
  ],
  skills: [{ id: 's', name: 'IT Service Management' }],
  education: [
    {
      id: 'ed',
      institution: item('Universitatea Tehnică a Moldovei'),
      qualification: item('Bachelor of Engineering - BE, Information Technology'),
    },
  ],
  languages: [
    { id: 'l1', name: item('English'), cefr: item('C1') },
    { id: 'l2', name: item('Russian'), cefr: item('C2') },
  ],
} as unknown as ResumeDocument;

/** Переводы, какие даёт модель: по-русски, с теми же числами. */
const RU: Record<string, string> = {
  'Head of Customer Support': 'Руководитель клиентской поддержки',
  Remote: 'Удалённо',
  [ABOUT[0]!]:
    'Я выстраиваю, масштабирую и трансформирую технологические организации, которые приносят выручку, а не только поддерживают бизнес.',
  [ABOUT[1]!]:
    'За 15+ лет я руководил ИТ, облачной инфраструктурой, SaaS и техническими операциями на мировых рынках.',
  [ABOUT[2]!]:
    'Моя ключевая экспертиза — сочетание ответственности за P&L и высшего руководства с практическими навыками в ИИ: превращаю отстающие технологические подразделения в высокомаржинальные масштабируемые сервисы без корпоративной бюрократии.',
  [ABOUT[3]!]:
    'Продажа за $100M: стал сооснователем и масштабировал Fishance Berhad (Малайзия) с посевных $73K до годовой выручки $50M+ и продажи стратегическому инвестору за $100M.',
  [ABOUT[4]!]:
    'Выстроил сквозные технологии и операции на 35 аквафермах и комбикормовом заводе с командой из 10+ национальностей.',
  'Independent AI Consultant & Solutions Architect': 'Независимый консультант по ИИ и архитектор решений',
  [OPTILAB[0]!]:
    'Основал независимую консультационную практику в области ИИ и технологий, специализирующуюся на автоматизации корпоративных процессов и внедрении мультиагентных систем.',
  [OPTILAB[1]!]:
    'Спроектировал мультиагентные AI-пайплайны (n8n, ComfyUI, LLM-агенты) для автоматической обработки документов, интеллектуальных процессов поддержки и автоматизации контента.',
  [OPTILAB[2]!]:
    'Спроектировал, разработал и запустил eterapy.com — сквозную SaaS-платформу на основе ИИ с веб- и мобильным приложениями, Telegram Mini App и автоматическими платёжными шлюзами.',
  [OPTILAB[3]!]:
    'Научился создавать и использовать MCP и спроектировал архитектуру LLM Gateway на примере e-therapy.',
  [OPTILAB[4]!]: 'Консультировал клиентов по стратегии внедрения ИИ и планам автоматизации.',
  'VP of Technology & IT Operations': 'Вице-президент по технологиям и ИТ-операциям',
  [ROSSETI[0]!]: 'Годовая выручка выросла с 230 до 920 млн рублей (+300%).',
  [ROSSETI[1]!]:
    'Повысил рентабельность с 16% до 40% за счёт автоматизации процессов и оптимизации затрат.',
  'Head of Technical Support and Internal Services':
    'Руководитель технической поддержки и внутренних сервисов',
  'Increased CSAT from 25% to 85%.': 'Повысил CSAT с 25% до 85%.',
  'Premium Support Lead': 'Руководитель премиальной поддержки',
  'Reduced incident resolution time by 40% through structured coordination of L1, L2, and application support teams (20+ engineers).':
    'Сократил время устранения инцидентов на 40% благодаря координации команд поддержки L1, L2 и приложений (20+ инженеров).',
  'Bachelor of Engineering - BE, Information Technology':
    'Бакалавр инженерии — BE, информационные технологии',
};

const translator = () => ({
  translate: vi.fn(async ({ bullets }: BulletTranslationRequest) => ({
    bullets: bullets.flatMap(({ key, text }) =>
      RU[text] === undefined ? [] : [{ key, text: RU[text]! }],
    ),
  })),
});

/** Факты листа: по месту — должность, число пунктов и все числа; без слов, которые переводятся. */
function factsOf(document: ResumeDocument) {
  return {
    places: document.experience.map((entry) => ({
      title: Boolean(entry.title?.value.trim()),
      bullets: entry.bullets.length,
      numbers: entry.bullets.flatMap(({ value }) => quantitiesOf(value)).sort(),
    })),
    about: quantitiesOf(document.about ?? ''),
    education: document.education.length,
    languages: document.languages.map((entry) => entry.cefr?.value),
  };
}

const LATIN_PHRASE = /\b[A-Za-z]{3,}(?:\s+[a-z]{2,}){2,}/u;

describe('B785: русский лист = английский по фактам', () => {
  it('каждое место, пункт и число на месте, текст русский целиком', async () => {
    const rewriter = translator();
    const result = await translateDocument(english, 'ru', {}, rewriter, 5_000);
    const russian = translatedDocument(english, 'ru', result.translations);
    expect(result.complete).toBe(true);
    expect(factsOf(russian)).toEqual(factsOf(english));
    expect(russian.about).toMatch(/^Я выстраиваю/u);
    expect(russian.about).toContain('Fishance Berhad');
    expect(russian.about).not.toMatch(LATIN_PHRASE);
    const shown = [
      russian.targetRole,
      ...russian.experience.flatMap((entry) => [
        entry.title?.value,
        ...entry.bullets.map((bullet) => bullet.value),
      ]),
      ...russian.education.map((entry) => entry.qualification?.value),
      ...russian.languages.map((entry) => entry.name?.value),
    ];
    for (const text of shown) expect(text).toMatch(/[а-яё]/iu);
    expect(russian.languages.map((entry) => entry.name?.value)).toEqual(['Английский', 'Русский']);
  });

  it('предложение «О себе» с личным действием спрашивается один раз', async () => {
    const rewriter = translator();
    await translateDocument(english, 'ru', {}, rewriter, 5_000);
    const asked = rewriter.translate.mock.calls.map(([request]) => request.bullets[0]!.text);
    expect(asked.filter((text) => ABOUT.includes(text))).toHaveLength(ABOUT.length);
  });
});

describe('B785: личное действие в переводе', () => {
  it('строка без действия кандидата не получает его в переводе', async () => {
    const line = { kind: 'text' as const, text: 'The support team grew to 11 engineers.' };
    const { checkedTranslation } = await import('./resumeTranslationCheck');
    expect(checkedTranslation(line, 'Вырастил команду поддержки до 11 инженеров.', 'ru', [])).toBeNull();
    expect(
      checkedTranslation(line, 'Команда поддержки выросла до 11 инженеров.', 'ru', []),
    ).not.toBeNull();
  });
});

describe('B785: строка, отклонённая прежней проверкой', () => {
  const stale = { [`ru:${english.about}`]: english.about! };

  it('сохранённая как есть строка «О себе» спрашивается ещё раз и переводится', async () => {
    const rewriter = translator();
    const result = await translateDocument(english, 'ru', stale, rewriter, 5_000);
    const russian = translatedDocument(english, 'ru', result.translations);
    expect(russian.about).toMatch(/^Я выстраиваю/u);
  });

  it('после повторного отказа строка больше не спрашивается', async () => {
    const silent = {
      translate: vi.fn(async (_request: BulletTranslationRequest) => ({
        bullets: [] as { key: string; text: string }[],
      })),
    };
    const refusing = {
      translate: vi.fn(async ({ bullets }: BulletTranslationRequest) => ({
        bullets: bullets.map(({ key, text }) => ({ key, text })),
      })),
    };
    const first = await translateDocument(english, 'ru', stale, refusing, 5_000);
    await translateDocument(english, 'ru', first.translations, silent, 5_000);
    const asked = silent.translate.mock.calls.flatMap(([request]) =>
      request.bullets.map(({ text }) => text),
    );
    expect(asked.filter((text) => ABOUT.includes(text))).toHaveLength(0);
  });
});
