import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../coach/coachApi';
import {
  LANDING_STATS_SNAPSHOT,
  applyLandingStats,
  landingTokenStats,
  type LandingStats,
} from '../../../shared/landingStats';
import { LandingPage } from './LandingPage';
import { HOME_TIERS } from './landingHomeContent';
import { TARIFF_LEVELS } from '../tariffs/tariffsData';

const candidate = {
  id: 'u1',
  candidateId: 'c1',
  username: 'maria',
  displayName: 'Мария',
  role: 'candidate',
} as unknown as AuthUser;
const admin = { ...candidate, role: 'admin' } as unknown as AuthUser;

const FEED_STATS: LandingStats = {
  ...LANDING_STATS_SNAPSHOT,
  reach: { companies: 67_726, careerSites: 13_514, newToday: 5_976 },
  feed: Array.from({ length: 12 }, (_, index) => ({
    title: `Бухгалтер ${index}`,
    salary: '120–140 тыс. ₽ в месяц',
    meta: 'Офис · Москва · Сбер',
    href: `/vacancies/job/accountant-${index}`,
  })),
};

function render(session?: AuthUser | null, stats: LandingStats = FEED_STATS) {
  return renderToStaticMarkup(<LandingPage onNavigate={vi.fn()} session={session} stats={stats} />);
}

describe('LandingPage (B569, mockup 01-home)', () => {
  it('leads with the approved hero, lead and both actions', () => {
    const html = render();
    expect(html).toContain('Выберите роль. <span>Остальное подготовим\u00a0мы</span>');
    expect(html).toContain('Не ищите работу. Выбирайте');
    expect(html).toContain('Загрузите резюме или расскажите о себе');
    expect(html).toMatch(/href="\/signup\?from=home" class="btn primary lg ps-guest">Найти роль</u);
    expect(html).toMatch(/href="\/app" class="btn primary lg ps-member">Открыть кабинет</u);
    expect(html).toContain('<a href="/vacancies">свежие вакансии</a>');
    expect(html).toContain('Скачать для');
    expect(html).toContain('/downloads/openqareer-macos.dmg');
    expect(html).toContain('/downloads/openqareer-windows.exe');
    expect(html.match(/class="macbadge"/gu)).toHaveLength(2);
  });

  it('has the seven screens with abilities and the tools anchor', () => {
    const html = render();
    expect(html.match(/class="scr[ "]/gu)).toHaveLength(7);
    expect(html).toContain('id="abilities"');
    expect(html).toContain('Импорт данных из LinkedIn и hh.ru');
    expect(html).toContain('id="tools"');
    expect(html).toContain('Попробуйте без регистрации');
    for (const href of ['/tools/salary-calculator', '/tools/resume', '/salaries', '/vacancies']) {
      expect(html).toContain(`href="${href}"`);
    }
  });

  it('counts unique vacancies with a date, never the 1.1 million records', () => {
    const html = render();
    expect(html).toContain('<b>712 тыс.</b> активных вакансий');
    expect(html).not.toContain('обновлено');
    expect(html).not.toContain('1,1 млн');
  });

  it('heads the feed with live reach chips, never with aggregators first (B648)', () => {
    const html = render();
    const head = html.slice(html.indexOf('class="src"'), html.indexOf('class="card raised"'));
    expect(head).toContain('67 тыс. компаний');
    expect(head).toContain('13 тыс. карьерных сайтов');
    expect(head).toContain('+5,9 тыс. за сутки');
    expect(head).not.toMatch(/hh\.ru|LinkedIn|и ещё/u);
  });

  it('feeds five rows that link to public catalog cards, with a pause button', () => {
    const html = render();
    expect(html.match(/<a href="\/vacancies\/job\/accountant-\d+">/gu)).toHaveLength(5);
    expect(html).toContain('Бухгалтер 0');
    expect(html).toContain('Офис · Москва · Сбер');
    expect(html).toContain('aria-pressed="false">Пауза</button>');
  });

  it('falls back to the snapshot rows, linked to the catalog, before the first reading', () => {
    const html = render(undefined, LANDING_STATS_SNAPSHOT);
    expect(html).toContain(LANDING_STATS_SNAPSHOT.vacancies[0]?.title);
    expect(html).toContain('<a href="/vacancies">');
  });

  it('prerenders tokens the server replaces, never a stale number', () => {
    const html = renderToStaticMarkup(
      <LandingPage onNavigate={vi.fn()} stats={landingTokenStats()} />,
    );
    for (const token of [
      '%%OQ_ACTIVE%%',
      '%%OQ_F0_HREF%%',
      '%%OQ_REACH_0%%',
      '%%OQ_STATS_JSON%%',
    ]) {
      expect(html).toContain(token);
    }
    const served = applyLandingStats(html, FEED_STATS);
    expect(served).not.toContain('%%OQ_');
    expect(served).toContain('href="/vacancies/job/accountant-0"');
    expect(served).toContain('712 тыс.');
    expect(served).toContain('67 тыс. компаний');
  });

  it('shows the tariffs of tariffsData in order, Pro recommended first on a phone', () => {
    const html = render();
    expect(HOME_TIERS.map((tier) => tier.name)).toEqual(
      TARIFF_LEVELS.filter((level) => level.id !== 'exec').map((level) => level.name),
    );
    expect(html).toContain('<span class="chip blue">Рекомендуем</span>');
    expect(html).toMatch(
      /class="btn primary" href="\/signup\?plan=pro&amp;from=home">Выбрать Pro</u,
    );
    expect(html).toContain('9 900 ₽');
    expect(html).not.toContain('Executive');
    expect(html.match(/aria-label="(Free|Standard|Pro|Max)"/gu)).toHaveLength(4);
    expect(html).not.toMatch(/пробн|24 час|без карты|возврат/iu);
  });

  it('keeps eight questions with links and the Mac app card', () => {
    const html = render();
    expect(html.match(/<details class="q">/gu)).toHaveLength(8);
    expect(html).toContain('href="/faq"');
    expect(html).toContain('В приложении: подключение hh.ru и LinkedIn');
  });

  it('publishes one organization graph with offers and no FAQPage', () => {
    const html = render();
    expect(html).toContain('"@type":"WebSite"');
    expect(html).toContain('"operatingSystem":"Web, macOS, Windows"');
    expect(html).not.toContain('"@type":"FAQPage"');
  });

  it('switches the header to the cabinet for a signed-in candidate', () => {
    const html = render(candidate);
    expect(html).toContain('Открыть кабинет');
    expect(html).toContain('href="/app"');
  });

  it('renders the console link for everyone, hidden until oq-auth-2.js marks an admin (B575)', () => {
    for (const html of [render(), render(candidate), render(admin)]) {
      expect(html).toMatch(
        /class="ps-btn is-cta ps-admin"[^>]*href="\/admin"|href="\/admin"[^>]*class="ps-btn is-cta ps-admin"/,
      );
    }
  });
});
