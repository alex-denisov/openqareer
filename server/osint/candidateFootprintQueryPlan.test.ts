import { describe, expect, it } from 'vitest';
import type { ResumeDraft } from '../domain/resumeDraft';
import {
  buildCandidateFootprintQueryPlan,
  extractUnidentifiedEmployers,
  ownedProfileUrls,
  toPublicFootprintQueryPlan,
} from './candidateFootprintQueryPlan';

describe('candidate footprint query plan', () => {
  it('lists only candidate profile identifiers and lets the candidate review masked email use', () => {
    const draft: ResumeDraft = {
      candidate: {
        fullName: 'Maria Petrova',
        photoUrl: 'https://images.example/maria.jpg',
        contact: {
          email: 'maria@example.test',
          phone: '+44 20 7946 0958',
          location: 'London, UK',
          telegram: '@maria_dev',
          linkedinUrl: 'https://www.linkedin.com/in/maria-petrova/',
          links: [
            'https://github.com/maria-dev',
            'https://portfolio.example/about',
            'https://malformed.example/not-profile',
          ],
        },
      },
      experience: [
        {
          id: 'experience-1',
          chronologyMemoryId: 'memory-1',
          title: 'Engineer',
          employer: 'Analytical Engines',
          current: true,
          bulletMemoryIds: [],
        },
        {
          id: 'experience-2',
          chronologyMemoryId: 'memory-2',
          title: 'Consultant',
          employer: 'Difference Company',
          current: false,
          bulletMemoryIds: [],
        },
      ],
      education: [],
      languages: [],
    };

    const internalPlan = buildCandidateFootprintQueryPlan(draft);
    const publicPlan = toPublicFootprintQueryPlan(internalPlan);
    const usernames = internalPlan.filter(
      (item): item is typeof item & { input: { readonly username: string } } =>
        'username' in item.input,
    );
    const email = internalPlan.find((item) => item.adapterId === 'hibp');
    const contextSearches = internalPlan.filter((item) => item.kind === 'work_context');

    expect(usernames.map((item) => `${item.adapterId}:${item.input.username}`)).toContain(
      'sherlock:maria-dev',
    );
    expect(usernames.map((item) => `${item.adapterId}:${item.input.username}`)).toContain(
      'maigret:maria-dev',
    );
    expect(email?.input).toEqual({ email: 'maria@example.test' });
    expect(contextSearches).toHaveLength(3);
    expect(contextSearches.some((item) => item.preview.includes('Analytical Engines'))).toBe(true);
    expect(contextSearches.some((item) => item.preview.includes('Difference Company'))).toBe(true);
    expect(contextSearches.some((item) => item.preview.includes('London, UK'))).toBe(true);
    expect(contextSearches.every((item) => item.adapterId === 'exa')).toBe(true);
    expect(publicPlan.some((item) => item.preview.includes('maria@example.test'))).toBe(false);
    expect(publicPlan.some((item) => item.preview.includes('+44 20 7946 0958'))).toBe(false);
    expect(JSON.stringify(publicPlan)).not.toContain('https://images.example/maria.jpg');
    expect(publicPlan.every((item) => item.selectedByDefault)).toBe(true);
    expect(new Set(publicPlan.map((item) => item.id)).size).toBe(publicPlan.length);
  });

  it('does not create searches when the profile has no identifiers', () => {
    const draft: ResumeDraft = {
      candidate: {},
      experience: [],
      education: [],
      languages: [],
    };

    expect(buildCandidateFootprintQueryPlan(draft)).toEqual([]);
  });

  it('B375: если у кандидата есть ссылка LinkedIn или ник, создаются проверки Sherlock, Maigret и Wayback', () => {
    const draftWithNick: ResumeDraft = {
      candidate: {
        contact: {
          telegram: '@alexey_lead',
        },
      },
      experience: [],
      education: [],
      languages: [],
    };
    const planFromNick = buildCandidateFootprintQueryPlan(draftWithNick);
    expect(planFromNick.some((item) => item.adapterId === 'sherlock')).toBe(true);
    expect(planFromNick.some((item) => item.adapterId === 'maigret')).toBe(true);
    expect(planFromNick.some((item) => item.adapterId === 'wayback')).toBe(true);

    const draftWithLinkedin: ResumeDraft = {
      candidate: {
        contact: {
          linkedinUrl: 'https://linkedin.com/in/alexey-denisov',
        },
      },
      experience: [],
      education: [],
      languages: [],
    };
    const planFromLi = buildCandidateFootprintQueryPlan(draftWithLinkedin);
    expect(planFromLi.some((item) => item.adapterId === 'sherlock')).toBe(true);
    expect(planFromLi.some((item) => item.adapterId === 'maigret')).toBe(true);
    expect(planFromLi.some((item) => item.adapterId === 'wayback')).toBe(true);
  });

  it('B375: HIBP предлагается отдельным пунктом «Проверить утечки по почте» с пометкой, что нужно согласие', () => {
    const draft: ResumeDraft = {
      candidate: {
        fullName: 'Иван Иванов',
        contact: {
          email: 'ivan@example.com',
        },
      },
      experience: [],
      education: [],
      languages: [],
    };
    const plan = buildCandidateFootprintQueryPlan(draft);
    const hibpItem = plan.find((item) => item.adapterId === 'hibp');
    expect(hibpItem).toBeDefined();
    expect(hibpItem?.preview).toContain('Проверить утечки по почте');
    expect(hibpItem?.preview).toContain('согласие');
  });

  it('B375: не включает описания вместо компаний в план запросов и выделяет их как неопределённые', () => {
    const draft: ResumeDraft = {
      candidate: {
        fullName: 'Алексей Иванов',
      },
      experience: [
        {
          id: 'exp-1',
          chronologyMemoryId: 'mem-1',
          title: 'Architect',
          employer: 'Enterprise Public Cloud Platform (IaaS / PaaS)',
          current: true,
          bulletMemoryIds: [],
        },
        {
          id: 'exp-2',
          chronologyMemoryId: 'mem-2',
          title: 'Lead',
          employer: 'Corporate University of a Top-Tier Financial Institution',
          current: false,
          bulletMemoryIds: [],
        },
        {
          id: 'exp-3',
          chronologyMemoryId: 'mem-3',
          title: 'Senior Engineer',
          employer: 'Яндекс',
          current: false,
          bulletMemoryIds: [],
        },
      ],
      education: [],
      languages: [],
    };
    const plan = buildCandidateFootprintQueryPlan(draft);
    const employerSearches = plan.filter((item) => item.kind === 'work_context');
    // Яндекс должен быть в плане
    expect(employerSearches.some((item) => item.preview.includes('Яндекс'))).toBe(true);
    // Описания не должны попадать в план
    expect(
      employerSearches.some((item) =>
        item.preview.includes('Enterprise Public Cloud Platform'),
      ),
    ).toBe(false);
    expect(
      employerSearches.some((item) =>
        item.preview.includes('Corporate University of a Top-Tier'),
      ),
    ).toBe(false);

    // extractUnidentifiedEmployers возвращает неопределённые компании
    const unidentified = extractUnidentifiedEmployers(draft);
    expect(unidentified).toEqual([
      'Enterprise Public Cloud Platform (IaaS / PaaS)',
      'Corporate University of a Top-Tier Financial Institution',
    ]);

    // Ручной ввод добавляет компанию в план запросов
    const planWithManual = buildCandidateFootprintQueryPlan(draft, {
      manualEmployers: ['Acme Corp', 'Сбер'],
    });
    const manualSearches = planWithManual.filter((item) => item.kind === 'work_context');
    expect(manualSearches.some((item) => item.preview.includes('Acme Corp'))).toBe(true);
    expect(manualSearches.some((item) => item.preview.includes('Сбер'))).toBe(true);
  });
});


describe('B668: YouTube в плане проверки', () => {
  const draft = (links: readonly string[]): ResumeDraft => ({
    candidate: { fullName: 'Мария Соколова', contact: { links: [...links] } },
    experience: [],
  }) as unknown as ResumeDraft;
  const links = [
    'https://www.youtube.com/@msokolova',
    'https://www.instagram.com/msokolova',
    'https://www.reddit.com/user/msokolova',
    'https://www.tiktok.com/@msokolova',
  ];

  it('с флагом — пункт канала YouTube; Instagram, Reddit и TikTok остаются ссылками без запроса', () => {
    const plan = buildCandidateFootprintQueryPlan(draft(links), { youtube: true });
    const youtube = plan.filter((item) => item.adapterId === 'youtube');
    expect(youtube).toEqual([
      expect.objectContaining({
        kind: 'profile_url',
        preview: 'Проверить архив публичной страницы https://www.youtube.com/@msokolova',
        input: { profileUrl: 'https://www.youtube.com/@msokolova' },
      }),
    ]);
    expect(plan.some((item) => item.adapterId === 'youtube' && /instagram|reddit|tiktok/u.test(item.preview))).toBe(false);
  });

  it('без флага план прежний: пункта YouTube нет', () => {
    const before = buildCandidateFootprintQueryPlan(draft(links));
    expect(before.some((item) => item.adapterId === 'youtube')).toBe(false);
    const withFlag = buildCandidateFootprintQueryPlan(draft(links), { youtube: true });
    const fresh = new Set(['youtube', 'instagram', 'tiktok', 'reddit']);
    expect(withFlag.filter((item) => !fresh.has(item.adapterId))).toEqual(before);
  });

  it('с флагом ник проверяется в Instagram, TikTok и Reddit — в той же строке, что и ник', () => {
    const withNick = {
      candidate: { fullName: 'Мария Соколова', contact: { links: [], telegram: '@msokolova' } },
      experience: [],
    } as unknown as ResumeDraft;
    const plan = buildCandidateFootprintQueryPlan(withNick, { youtube: true });
    const networks = plan.filter((item) => ['instagram', 'tiktok', 'reddit'].includes(item.adapterId));
    expect(networks.map((item) => [item.adapterId, item.kind, item.input])).toEqual([
      ['instagram', 'username', { username: 'msokolova' }],
      ['tiktok', 'username', { username: 'msokolova' }],
      ['reddit', 'username', { username: 'msokolova' }],
    ]);
    const nickRow = plan.find((item) => item.adapterId === 'sherlock')!.preview;
    expect(networks.every((item) => item.preview === nickRow)).toBe(true);
    expect(buildCandidateFootprintQueryPlan(withNick).some((item) => item.adapterId === 'tiktok')).toBe(false);
  });
});

describe('B668: квота YouTube', () => {
  it('не больше трёх каналов за проверку', () => {
    const links = ['a', 'b', 'c', 'd'].map((n) => `https://www.youtube.com/@${n}`);
    const draft = { candidate: { fullName: 'A B', contact: { links } }, experience: [] } as unknown as ResumeDraft;
    const plan = buildCandidateFootprintQueryPlan(draft, { youtube: true });
    expect(plan.filter((item) => item.adapterId === 'youtube')).toHaveLength(3);
  });
});

describe('B668: брендовый аккаунт площадки в контактах', () => {
  const draft = (links: readonly string[]): ResumeDraft => ({
    candidate: { fullName: 'Мария Соколова', contact: { links: [...links] } },
    experience: [],
  }) as unknown as ResumeDraft;

  it('youtube.com/@YouTube не входит ни в архив, ни в канал, ни в ники', () => {
    const plan = buildCandidateFootprintQueryPlan(
      draft(['https://www.youtube.com/@YouTube', 'https://t.me/msokolova']),
      { youtube: true },
    );
    expect(plan.some((item) => /youtube/iu.test(JSON.stringify(item.input)))).toBe(false);
    expect(plan.some((item) => 'profileUrl' in item.input && item.input.profileUrl === 'https://t.me/msokolova')).toBe(true);
  });

  it('ссылки из профиля — без догаданных адресов LinkedIn', () => {
    expect(ownedProfileUrls(draft(['https://t.me/msokolova', 'https://www.tiktok.com/@tiktok']))).toEqual([
      'https://t.me/msokolova',
    ]);
  });
});

describe('B668: канал YouTube по нику', () => {
  const draft = (telegram: string, links: readonly string[] = []): ResumeDraft => ({
    candidate: { fullName: 'Мария Соколова', contact: { telegram, links: [...links] } },
    experience: [],
  }) as unknown as ResumeDraft;

  it('с флагом — пункт YouTube по нику в той же строке плана, что и ник', () => {
    const plan = buildCandidateFootprintQueryPlan(draft('@msokolova'), { youtube: true });
    const byNick = plan.filter((item) => item.adapterId === 'youtube' && 'username' in item.input);
    expect(byNick).toEqual([
      expect.objectContaining({
        kind: 'username',
        preview: 'Проверить открытые профили под ником «msokolova»',
        input: { username: 'msokolova' },
      }),
    ]);
    const nickRow = plan.filter((item) => item.preview === byNick[0]!.preview).map((item) => item.adapterId);
    expect(nickRow).toEqual(['sherlock', 'maigret', 'youtube', 'instagram', 'tiktok', 'reddit']);
  });

  it('без флага пункта по нику нет', () => {
    const plan = buildCandidateFootprintQueryPlan(draft('@msokolova'));
    expect(plan.some((item) => item.adapterId === 'youtube')).toBe(false);
  });
});
