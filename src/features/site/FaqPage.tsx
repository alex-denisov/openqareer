import React from 'react';
import { ArrowRight, MagnifyingGlass } from '@phosphor-icons/react';
import { DocCrumbs, PublicDocShell, type DocPageProps } from './PublicDocShell';
import { SiteLink } from './SiteLink';
import { FAQ_COUNT, FAQ_TOPICS, type FaqEntry, type FaqTopic } from './faqPageContent';
import { pluralRu } from '../../../shared/pluralRu';
import { faqStructuredData } from './publicSiteStructuredData';
import {
  LANDING_STATS_SNAPSHOT,
  LANDING_TOKENS,
  formatPoolCount,
  landingReachChips,
  type LandingStats,
} from '../../../shared/landingStats';
import { LANDING_STATS_SCRIPT_ID } from '../../../shared/landingStatsScriptId';
import { capturedLandingStats } from './embeddedLandingStats';

export const FAQ_TITLE = 'Какую работу выбрать: ответы на вопросы | openqareer';
export const FAQ_DESCRIPTION = `Ответы на ${pluralRu(FAQ_COUNT, ['вопрос', 'вопроса', 'вопросов'])} о поиске работы: какую работу выбрать, кем можно работать, что писать в отклике, как найти работу и пройти собеседование.`;
const SIGNUP = '/signup?from=faq';
const PHONE_QUERY = '(max-width: 760px)';

function ArrowLink({
  href,
  className,
  children,
}: Readonly<{ href: string; className: string; children: React.ReactNode }>) {
  return (
    <a className={className} href={href}>
      {children}
      <ArrowRight size={16} className="pg-icon" aria-hidden="true" />
    </a>
  );
}

function Entry({
  entry,
  choice,
  open,
  onToggle,
  hidden,
  isFirst,
}: Readonly<{
  entry: FaqEntry;
  choice: boolean | undefined;
  open: boolean;
  onToggle: () => void;
  hidden: boolean;
  isFirst: boolean;
}>) {
  return (
    <article
      className={`pg-qa${choice === true ? ' is-open' : ''}${choice === false ? ' is-closed' : ''}${isFirst ? ' is-first' : ''}`}
      id={entry.id}
      hidden={hidden}
    >
      <h3>
        <button type="button" className="pg-qbtn" aria-expanded={open} onClick={onToggle}>
          {entry.question}
        </button>
      </h3>
      <p>{entry.answer}</p>
      {entry.go ? (
        <ArrowLink className="pg-link pg-go" href={entry.go.href}>
          {entry.go.text}
        </ArrowLink>
      ) : null}
    </article>
  );
}

function Topic({
  topic,
  isOpen,
  choiceOf,
  toggle,
  query,
  children,
}: Readonly<{
  children?: React.ReactNode;
  topic: FaqTopic;
  isOpen: (id: string, first: boolean) => boolean;
  choiceOf: (id: string) => boolean | undefined;
  toggle: (id: string, first: boolean) => void;
  query: string;
}>) {
  return (
    <section className="pg-topic" id={topic.id} aria-labelledby={`h-${topic.id}`}>
      <header>
        <h2 id={`h-${topic.id}`}>{topic.title}</h2>
        {topic.link ? (
          <ArrowLink className="pg-link" href={topic.link.href}>
            {topic.link.text}
          </ArrowLink>
        ) : null}
      </header>
      {topic.items.map((entry, index) => (
        <Entry
          key={entry.id}
          entry={entry}
          isFirst={index === 0}
          choice={choiceOf(entry.id)}
          open={isOpen(entry.id, index === 0)}
          onToggle={() => toggle(entry.id, index === 0)}
          hidden={
            query !== '' && !`${entry.question} ${entry.answer}`.toLowerCase().includes(query)
          }
        />
      ))}
      {children}
    </section>
  );
}

/** First answer of a topic is open on desktop; a phone starts folded. */
function useOpenState() {
  const [desktop, setDesktop] = React.useState(true);
  const [chosen, setChosen] = React.useState<Readonly<Record<string, boolean>>>({});
  React.useEffect(() => {
    setDesktop(!window.matchMedia(PHONE_QUERY).matches);
    const id = window.location.hash.slice(1);
    if (id) setChosen((state) => ({ ...state, [id]: true }));
  }, []);
  const isOpen = (id: string, first: boolean) => chosen[id] ?? (first && desktop);
  const toggle = (id: string, first: boolean) =>
    setChosen((state) => ({ ...state, [id]: !(state[id] ?? (first && desktop)) }));
  const choiceOf = (id: string) => chosen[id];
  return { isOpen, choiceOf, toggle };
}

/** The topic the reader is in, for the contents list. */
function useCurrentTopic(): string {
  const [current, setCurrent] = React.useState(FAQ_TOPICS[0]?.id ?? '');
  React.useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setCurrent(entry.target.id);
        });
      },
      { rootMargin: '-30% 0px -60% 0px' },
    );
    document.querySelectorAll('.pg-topic').forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, []);
  return current;
}

function Contents({ current }: Readonly<{ current: string }>) {
  return (
    <nav className="pg-toc" aria-label="Темы">
      {FAQ_TOPICS.map((topic) => (
        <a key={topic.id} href={`#${topic.id}`} aria-current={topic.id === current}>
          {topic.title} <span>{topic.items.length}</span>
        </a>
      ))}
      <div className="pg-toc-side">
        <b>Не нашли свой вопрос?</b>
        <p>
          Загрузите резюме — openqareer покажет, что мешает именно вам: резюме, отклик или ожидания
          по зарплате.
        </p>
        <a className="pg-btn is-primary" href={SIGNUP}>
          Загрузить резюме
        </a>
      </div>
    </nav>
  );
}

/** Pool numbers: tokens in the prerendered file, the server's reading in the browser. */
function LiveCount({ stats }: Readonly<{ stats: LandingStats }>) {
  const tokens = stats.activeCount < 0;
  const active = tokens ? LANDING_TOKENS.active : formatPoolCount(stats.activeCount);
  const companies = tokens ? LANDING_TOKENS.reach(0) : (landingReachChips(stats)[0] ?? '');
  const json = tokens ? LANDING_TOKENS.json : JSON.stringify(stats).replace(/</gu, '\\u003c');
  return (
    <>
      <p className="pg-live">
        <b>{active}</b> активных вакансий · {companies}
      </p>
      <script
        type="application/json"
        id={LANDING_STATS_SCRIPT_ID}
        dangerouslySetInnerHTML={{ __html: json }}
      />
    </>
  );
}

function FaqHero({
  query,
  onQuery,
  stats,
}: Readonly<{ query: string; onQuery: (value: string) => void; stats: LandingStats }>) {
  return (
    <section className="pg-hero">
      <div className="ps-wrap">
        <span className="pg-eyebrow">
          Ответы на {pluralRu(FAQ_COUNT, ['главный вопрос', 'главных вопроса', 'главных вопросов'])}{' '}
          о поиске работы
        </span>
        <h1>Какую работу выбрать и как её найти</h1>
        <p className="pg-lead">
          Кем можно работать с вашим опытом, как найти работу, почему нет ответа на отклики, что
          говорить на собеседовании и как не продешевить с оффером.
        </p>
        <form className="pg-search" role="search" onSubmit={(event) => event.preventDefault()}>
          <MagnifyingGlass size={18} aria-hidden="true" />
          <label className="pg-sr" htmlFor="fq-s">
            Найти вопрос
          </label>
          <input
            id="fq-s"
            placeholder="Например: что писать в отклике"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
          />
        </form>
        <LiveCount stats={stats} />
      </div>
    </section>
  );
}

function FaqCta({ onNavigate }: Readonly<{ onNavigate: DocPageProps['onNavigate'] }>) {
  return (
    <div className="pg-strip pg-cta-mid">
      <div>
        <h3>Узнайте, что мешает именно вам</h3>
        <p>Загрузите резюме: покажем должности, на которые вы проходите, и вакансии под них.</p>
      </div>
      <SiteLink to={SIGNUP} className="pg-btn is-primary is-lg" onNavigate={onNavigate}>
        Загрузить резюме
      </SiteLink>
    </div>
  );
}

export function FaqPage({
  onNavigate,
  signedIn,
  isAdmin,
  stats,
}: DocPageProps & { readonly stats?: LandingStats }) {
  const live = stats ?? capturedLandingStats() ?? LANDING_STATS_SNAPSHOT;
  const [query, setQuery] = React.useState('');
  const { isOpen, choiceOf, toggle } = useOpenState();
  const current = useCurrentTopic();
  const needle = query.trim().toLowerCase();
  return (
    <PublicDocShell
      onNavigate={onNavigate}
      signedIn={signedIn}
      isAdmin={isAdmin}
      title={FAQ_TITLE}
      current="faq"
      structuredData={faqStructuredData()}
    >
      <DocCrumbs current="Вопросы и ответы" onNavigate={onNavigate} />
      <FaqHero query={query} onQuery={setQuery} stats={live} />
      <div className="ps-wrap pg-fq">
        <Contents current={current} />
        <div>
          {FAQ_TOPICS.map((topic, index) => (
            <Topic
              key={topic.id}
              topic={topic}
              isOpen={isOpen}
              choiceOf={choiceOf}
              toggle={toggle}
              query={needle}
            >
              {index === FAQ_TOPICS.length - 1 ? <FaqCta onNavigate={onNavigate} /> : null}
            </Topic>
          ))}
        </div>
      </div>
    </PublicDocShell>
  );
}
