/**
 * The consultant rewrites what the candidate said into resume bullets
 * (owner, 29.10): a fact from the conversation is a fragment of speech
 * («Стало семь», «Из семи сменились») and never lands in the profile as is.
 * The model groups the facts by workplace and writes a few achievement
 * bullets per place; this module chooses its input, checks its answer and
 * applies the accepted rewrite to the draft. Every bullet cites the facts it
 * came from, and the facts themselves stay untouched in memory.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  MAX_BULLETS_PER_PLACE,
  MAX_FACT_REWRITES,
  MAX_REWRITE_BULLETS,
  type ResumeDraft,
  type ResumeFactRewriteBullet,
  type ResumeFactRewriteProposal,
  type ResumeFactRewriteRecord,
} from './resumeDraft';
import { placeLanguages, textLanguage, type ProfileLanguage } from './profileLanguage';

export const EXPERIENCE_FACT_REWRITE_PROMPT_REVISION = 'experience-fact-rewrite-2026-11-01';

/** The memory fields this step reads; both the server and the client records have them. */
export interface RewriteMemory {
  readonly id: string;
  readonly kind: string;
  readonly domain: string;
  readonly statement: string;
  readonly status: string;
  readonly provenance?: { readonly kind: string };
}

const PLACEABLE_DOMAINS = new Set(['responsibility', 'outcome', 'role-evidence', 'skill']);
const CONVERSATION_ORIGINS = new Set(['candidate', 'consultant']);
const MAX_FACTS_PER_REQUEST = 150;
const MAX_BULLETS_PER_REWRITE_PLACE = 8;
const MIN_BULLET_LENGTH = 12;
const MAX_BULLET_LENGTH = 320;

export interface RewritePlace {
  readonly experienceId: string;
  readonly employer: string;
  readonly title: string;
  readonly period: string;
  readonly existingBullets: readonly string[];
  /** The profile's language for this place: its bullets are written in it (owner, 01.11). */
  readonly language: ProfileLanguage;
}

export interface RewriteFact {
  readonly id: string;
  readonly domain: string;
  readonly statement: string;
}

export interface FactRewriteRequest {
  readonly places: readonly RewritePlace[];
  readonly facts: readonly RewriteFact[];
  /** Bullets of the previous answer the checks refused, with the reason: the model rewrites them. */
  readonly corrections?: readonly string[];
}

export interface ProposedBullet {
  readonly text: string;
  readonly sourceFactIds: readonly string[];
  /** B786: the line already in the place this bullet takes the place of. */
  readonly replacesMemoryId?: string;
}

export interface ProposedPlace {
  readonly experienceId: string;
  readonly bullets: readonly ProposedBullet[];
}

export type FactRewriteProposal = ResumeFactRewriteProposal;

function linkedMemoryIds(draft: ResumeDraft): Set<string> {
  const lists = [
    draft.skills,
    draft.education,
    draft.courses,
    draft.tests,
    draft.recommendations,
    draft.languages,
    draft.certifications,
    draft.projects,
    draft.achievements,
  ];
  return new Set(
    [
      draft.candidate.aboutMemoryId,
      ...draft.experience.flatMap((entry) => [
        entry.chronologyMemoryId,
        entry.descriptionMemoryId,
        ...entry.bulletMemoryIds,
      ]),
      ...lists.flatMap((list) => (list ?? []).map((entry) => entry.evidenceMemoryId)),
    ].filter((id): id is string => Boolean(id)),
  );
}

/** Source facts of consultant bullets that are still in the resume. */
function rewrittenFactIds(draft: ResumeDraft, linked: ReadonlySet<string>): Set<string> {
  return new Set(
    (draft.factRewrites ?? []).flatMap((rewrite) =>
      rewrite.bullets
        .filter((bullet) => linked.has(bullet.memoryId))
        .flatMap((bullet) => bullet.sourceFactIds),
    ),
  );
}

/**
 * Confirmed conversation facts that are not in the resume, not already
 * rewritten into a bullet that is still there, and not declined.
 */
export function rewriteSourceFacts<T extends RewriteMemory>(
  draft: ResumeDraft,
  memory: readonly T[],
): T[] {
  const linked = linkedMemoryIds(draft);
  const rewritten = rewrittenFactIds(draft, linked);
  // A consultant bullet that lost its place (a re-import, a stale save) is
  // still the consultant's text, never input for another rewrite.
  const bullets = new Set(
    (draft.factRewrites ?? []).flatMap((rewrite) => rewrite.bullets.map((b) => b.memoryId)),
  );
  const declined = new Set(draft.declinedFactIds ?? []);
  return memory.filter(
    (item) =>
      item.kind === 'fact' &&
      (item.status === 'confirmed' || item.status === 'corrected') &&
      CONVERSATION_ORIGINS.has(item.provenance?.kind ?? '') &&
      PLACEABLE_DOMAINS.has(item.domain) &&
      !linked.has(item.id) &&
      !rewritten.has(item.id) &&
      !bullets.has(item.id) &&
      !declined.has(item.id),
  );
}

function periodOf(entry: ResumeDraft['experience'][number]): string {
  return [entry.startDate, entry.current ? 'по настоящее время' : entry.endDate]
    .filter(Boolean)
    .join(' — ');
}

/** Digest of the rewrite input: a kept proposal holds while facts and places stay the same. */
export function factRewriteDigest(request: FactRewriteRequest): string {
  const places = request.places.map(({ language: _language, ...place }) => place);
  return createHash('sha256')
    .update(JSON.stringify({ ...request, places }))
    .digest('hex');
}

export function buildFactRewriteRequest(
  draft: ResumeDraft,
  memory: readonly RewriteMemory[],
): FactRewriteRequest {
  const statements = new Map(memory.map((item) => [item.id, item.statement]));
  const languages = placeLanguages(draft, statements);
  return {
    places: draft.experience.map((entry) => ({
      experienceId: entry.id,
      employer: entry.employer ?? '',
      title: entry.title ?? '',
      period: periodOf(entry),
      existingBullets: entry.bulletMemoryIds.map((id) => statements.get(id) ?? '').filter(Boolean),
      language: languages.get(entry.id) ?? 'ru',
    })),
    facts: rewriteSourceFacts(draft, memory)
      .slice(0, MAX_FACTS_PER_REQUEST)
      .map((item) => ({ id: item.id, domain: item.domain, statement: item.statement })),
  };
}

export const EXPERIENCE_FACT_REWRITE_INSTRUCTIONS = `Ты карьерный консультант. Кандидат рассказал о своём опыте в беседе; ниже его места работы из профиля и факты из беседы. Факты — это дословные обрывки речи. Перепиши их в пункты резюме для блока «Опыт».

Правила:
1. Пиши на языке профиля — он указан у каждого места в поле language: "en" — по-английски, "ru" — по-русски. Факты из беседы могут быть на другом языке: переводи их, сохраняя смысл. Стиль достижений: одно предложение, начинается с глагола прошедшего времени («Сократил…», «Построил…», «Вырастил…»; по-английски «Reduced…», «Built…», «Grew…»). Без «я», «мы», «наверное», «по-моему», «скорее всего» (по-английски без I, we, my, our).
2. Числа, проценты, суммы, названия компаний, продуктов и технологий бери только из фактов и пиши их цифрами, как в факте. Ничего не придумывай и не округляй.
3. Каждый содержательный факт должен войти хотя бы в один пункт. Результаты с числами — выручка, маржа, рост команды, SLA, снижение числа обращений, продажа компании — самое ценное, их не отбрасывай никогда. Связанные факты одного места объединяй в один пункт: «Команда расширилась с четырёх до одиннадцати» и «следил за нагрузкой каждого» — части одной истории. В sourceFactIds пункта перечисли все факты, из которых он собран.
4. Если в факте есть оговорка («не с нуля», «скорее всего», «были несущественные просадки»), возьми из него твёрдую часть и напиши её без оговорки, не преувеличивая: «Не с нуля построил DevOps, но привил практику всем подразделениям» → «Внедрил практику DevOps во всех подразделениях обслуживания». Не приписывай кандидату больше, чем в фактах: команды, перешедшие из других подразделений, — не «вырастил команду»; обязанности его подчинённых — не его личные; «по-моему 18» — «около 18».
5. В droppedFactIds клади только факты, в которых нет ничего для резюме: обрывки без смысла сами по себе («Стало семь», «Из семи сменились», «Блок второй рост сети»), сомнения целиком («не помню контекст»), споры о названии должности, мнения. Факт, который уже вошёл в пункт, не клади никуда больше.
6. Место работы выбирай по названию компании, продукту, отрасли, периоду, должности и уже имеющимся пунктам. В профиле компании могут называться нейтрально («Enterprise Energy IT Services», «Enterprise Public Cloud Platform»), а кандидат называет их по имени («Россети Цифра», «ВКТех»): сопоставь по отрасли и смыслу. Факты подряд обычно относятся к одному месту. Если место нельзя выбрать уверенно, положи id факта в unmatchedFactIds, а не в droppedFactIds.
7. existingBullets — пункты, которые уже есть в профиле. Они нужны, чтобы понять место и не повторяться; содержание и числа из них в новые пункты не переноси. Факт, который уже сказан в existingBullets своего места, положи в droppedFactIds.
8. На одно место — не больше восьми пунктов; если фактов больше, объединяй их. Пункт не длиннее 250 знаков.

Ответь только JSON: {"places":[{"experienceId":"...","bullets":[{"text":"...","sourceFactIds":["..."]}]}],"droppedFactIds":["..."],"unmatchedFactIds":["..."]}`;

export const EXPERIENCE_FACT_REWRITE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['places', 'droppedFactIds', 'unmatchedFactIds'],
  properties: {
    places: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['experienceId', 'bullets'],
        properties: {
          experienceId: { type: 'string' },
          bullets: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['text', 'sourceFactIds'],
              properties: {
                text: { type: 'string' },
                sourceFactIds: { type: 'array', items: { type: 'string' } },
              },
            },
          },
        },
      },
    },
    droppedFactIds: { type: 'array', items: { type: 'string' } },
    unmatchedFactIds: { type: 'array', items: { type: 'string' } },
  },
} as const;

export const factRewriteModelOutputSchema = z.object({
  places: z
    .array(
      z.object({
        experienceId: z.string(),
        bullets: z.array(
          z.object({ text: z.string(), sourceFactIds: z.array(z.string()).max(60) }),
        ),
      }),
    )
    .max(60),
  droppedFactIds: z.array(z.string()).optional(),
  unmatchedFactIds: z.array(z.string()).optional(),
});

export type FactRewriteModelOutput = z.infer<typeof factRewriteModelOutputSchema>;

export function factRewriteUserMessage(request: FactRewriteRequest): string {
  const { corrections, ...input } = request;
  const body = `<profile-and-facts>\n${JSON.stringify(input, null, 1)}\n</profile-and-facts>`;
  if (!corrections?.length) return body;
  return `${body}\n\nВ прошлом ответе эти пункты не прошли проверку: числа в них противоречат друг другу. Перепиши их так, чтобы всё сходилось, или убери лишнее число:\n${corrections.map((text) => `- ${text}`).join('\n')}`;
}

/** Number words a bullet may turn into digits («до одиннадцати» → «до 11»). */
const NUMBER_STEMS: ReadonlyArray<[stem: string, value: string]> = [
  ['одиннадцат', '11'],
  ['двенадцат', '12'],
  ['двадцат', '20'],
  ['тридцат', '30'],
  ['сорок', '40'],
  ['пятьдесят', '50'],
  ['сто', '100'],
  ['дв', '2'],
  ['тре', '3'],
  ['три', '3'],
  ['тр', '3'],
  ['четыр', '4'],
  ['пят', '5'],
  ['шест', '6'],
  ['сем', '7'],
  ['восем', '8'],
  ['девят', '9'],
  ['десят', '10'],
  ['одн', '1'],
  ['один', '1'],
];

function numbersIn(text: string): string[] {
  return [...text.matchAll(/\d+(?:[.,]\d+)?/gu)].map((match) => match[0].replace(',', '.'));
}

function numberWordsIn(text: string): string[] {
  const words = text
    .toLocaleLowerCase('ru-RU')
    .replace(/ё/gu, 'е')
    .split(/[^\p{L}]+/u);
  return words.flatMap((word) =>
    NUMBER_STEMS.filter(([stem]) => word.startsWith(stem)).map(([, value]) => value),
  );
}

const GROWTH =
  /(?:с\s+([\p{L}\d]+)\s+до\s+([\p{L}\d]+))|(?:from\s+(?:about\s+)?(\d+)\s+to\s+(?:about\s+)?(\d+))/iu;
const ADDED =
  /(?:(?:добави|наня|пополни|приня)\p{L}*\s+(?:ещё\s+|еще\s+)?([\p{L}\d]+))|(?:(?:adding|added|hiring|hired)\s+(\d+))/iu;

function numberOf(token: string): number | undefined {
  if (/^\d+$/u.test(token)) return Number(token);
  const word = token.toLocaleLowerCase('ru-RU').replace(/ё/gu, 'е');
  const stem = NUMBER_STEMS.find(([prefix]) => prefix.length > 2 && word.startsWith(prefix));
  return stem ? Number(stem[1]) : undefined;
}

/**
 * «с 4 до 11 инженеров, добавив 3» states three numbers that cannot all be
 * true (owner, 29.10). A bullet that says how many were added must add up.
 */
export function arithmeticFails(text: string): boolean {
  const growth = GROWTH.exec(text);
  const added = ADDED.exec(text);
  if (!growth || !added) return false;
  const [from, to, plus] = [
    growth[1] ?? growth[3],
    growth[2] ?? growth[4],
    added[1] ?? added[2],
  ].map((token) => numberOf(token ?? ''));
  if (from === undefined || to === undefined || plus === undefined) return false;
  return to - from !== plus;
}

/** A bullet may only state numbers its own sources state (digits or words). */
export function numbersAreSourced(text: string, sources: readonly string[]): boolean {
  const joined = sources.join(' ');
  const known = new Set([...numbersIn(joined), ...numberWordsIn(joined)]);
  return numbersIn(text).every((number) => known.has(number));
}

/** A resume bullet speaks without a subject: «я», «мы», «мой P&L» are the candidate's speech. */
const FIRST_PERSON =
  /(?:^|[^\p{L}])(?:я|мы|мой|моя|моё|мое|мои|моего|моей|моих|мне|меня|наш|наша|наше|наши|нашей|наших|нам|нас)(?=$|[^\p{L}])/iu;
/** Case-sensitive: «US» and «IT» are not pronouns. */
const FIRST_PERSON_EN = /(?:^|[^\p{L}])(?:I|[Ww]e|[Mm]y|[Oo]ur|[Mm]e)(?=$|[^\p{L}])/u;

export const speaksInFirstPerson = (text: string) =>
  FIRST_PERSON.test(text) || FIRST_PERSON_EN.test(text);

function cleanBulletText(text: string): string {
  const flat = text
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/^[-–—•*]\s*/u, '');
  return flat && !/[.!?…]$/u.test(flat) ? `${flat}.` : flat;
}

/** Shortest piece of a fact id that may stand for the whole one. */
const MIN_ID_PREFIX = 8;

/**
 * B814 (01.12): glm-5.3-flash returns the first eight characters of a fact id, and every bullet of
 * such an answer lost its sources. A piece stands for a fact only when exactly one fact starts with it.
 */
function resolveFactId(id: string, statements: ReadonlyMap<string, string>): string | null {
  if (statements.has(id)) return id;
  if (id.length < MIN_ID_PREFIX) return null;
  const matches = [...statements.keys()].filter((known) => known.startsWith(id));
  return matches.length === 1 ? matches[0]! : null;
}

/**
 * A bullet that may reach the profile: cites known facts, has a sane length,
 * is no verbatim fragment, speaks without a subject, states only sourced
 * numbers and is written in the place's language.
 */
export function checkedBullet(
  bullet: { readonly text: string; readonly sourceFactIds: readonly string[] },
  statements: ReadonlyMap<string, string>,
  language: ProfileLanguage,
): ProposedBullet | null {
  const sourceFactIds = [
    ...new Set(bullet.sourceFactIds.flatMap((id) => resolveFactId(id, statements) ?? [])),
  ];
  const text = cleanBulletText(bullet.text);
  if (sourceFactIds.length === 0) return null;
  if (text.length < MIN_BULLET_LENGTH || text.length > MAX_BULLET_LENGTH) return null;
  const sources = sourceFactIds.map((id) => statements.get(id) ?? '');
  // The model's text is the only thing that reaches the profile: a bullet
  // that copies a fragment word for word is the raw speech the owner refused.
  if (sources.some((source) => cleanBulletText(source) === text)) return null;
  if (speaksInFirstPerson(text) || arithmeticFails(text)) return null;
  if (!numbersAreSourced(text, sources)) return null;
  const written = textLanguage(text);
  if (written && written !== language) return null;
  return { text, sourceFactIds };
}

/**
 * Keeps only bullets that cite facts of the request, sit in a known place and
 * state no number their sources do not state. A place the model named twice
 * is merged; every fact no kept bullet uses is left out.
 */
export function checkFactRewrite(
  request: FactRewriteRequest,
  output: FactRewriteModelOutput,
  id: string,
): FactRewriteProposal {
  const statements = new Map(request.facts.map((fact) => [fact.id, fact.statement]));
  const order = request.places.map((place) => place.experienceId);
  const languages = new Map(request.places.map((place) => [place.experienceId, place.language]));
  const byPlace = new Map<string, ProposedBullet[]>();
  for (const place of output.places) {
    const language = languages.get(place.experienceId);
    if (!language) continue;
    const checked = place.bullets
      .map((bullet) => checkedBullet(bullet, statements, language))
      .filter((bullet): bullet is ProposedBullet => bullet !== null);
    const merged = [...(byPlace.get(place.experienceId) ?? []), ...checked];
    byPlace.set(place.experienceId, merged.slice(0, MAX_BULLETS_PER_REWRITE_PLACE));
  }
  let room = MAX_REWRITE_BULLETS;
  const places = order
    .map((experienceId) => {
      const bullets = (byPlace.get(experienceId) ?? []).slice(0, room);
      room -= bullets.length;
      return { experienceId, bullets };
    })
    .filter((place) => place.bullets.length > 0);
  const used = new Set(places.flatMap((place) => place.bullets.flatMap((b) => b.sourceFactIds)));
  const sourceFactIds = request.facts.map((fact) => fact.id);
  return {
    id,
    places,
    leftOutFactIds: sourceFactIds.filter((factId) => !used.has(factId)),
    sourceFactIds,
  };
}

export interface AppliedFactRewrite {
  readonly draft: ResumeDraft;
  readonly record: ResumeFactRewriteRecord;
  readonly statements: readonly (ResumeFactRewriteBullet & { readonly text: string })[];
}

type PlacedBullet = ResumeFactRewriteBullet & { readonly text: string };

/** New bullets of one place: a replacement takes its line's position, the rest go last. */
function placeWithBullets(
  entry: ResumeDraft['experience'][number],
  proposed: readonly PlacedBullet[],
): ResumeDraft['experience'][number] {
  const own = proposed.filter((bullet) => bullet.experienceId === entry.id);
  if (own.length === 0) return entry;
  const swap = new Map(
    own.flatMap((bullet) =>
      bullet.replacedMemoryId && entry.bulletMemoryIds.includes(bullet.replacedMemoryId)
        ? [[bullet.replacedMemoryId, bullet.memoryId] as const]
        : [],
    ),
  );
  const swapped = new Set(swap.values());
  const ids = [
    ...entry.bulletMemoryIds.map((id) => swap.get(id) ?? id),
    ...own.filter((bullet) => !swapped.has(bullet.memoryId)).map((bullet) => bullet.memoryId),
  ];
  return { ...entry, bulletMemoryIds: ids.slice(0, MAX_BULLETS_PER_PLACE) };
}

/**
 * Appends each bullet, as a new fact id from `newMemoryId`, to its place and
 * declines the facts no bullet used, so no fragment is offered again.
 */
export function applyFactRewrite(
  draft: ResumeDraft,
  proposal: FactRewriteProposal,
  newMemoryId: () => string,
  appliedAt: string,
): AppliedFactRewrite {
  const proposed = proposal.places.flatMap((place) =>
    place.bullets.map((bullet) => ({
      memoryId: newMemoryId(),
      experienceId: place.experienceId,
      sourceFactIds: bullet.sourceFactIds,
      text: bullet.text,
      ...(bullet.replacesMemoryId ? { replacedMemoryId: bullet.replacesMemoryId } : {}),
    })),
  );
  const experience = draft.experience.map((entry) => placeWithBullets(entry, proposed));
  // A bullet a full place could not take becomes no fact at all.
  const placed = new Set(experience.flatMap((entry) => entry.bulletMemoryIds));
  const statements = proposed.filter((bullet) => placed.has(bullet.memoryId));
  const alreadyDeclined = new Set(draft.declinedFactIds ?? []);
  const declined = proposal.leftOutFactIds.filter((factId) => !alreadyDeclined.has(factId));
  const record: ResumeFactRewriteRecord = {
    id: proposal.id,
    appliedAt,
    bullets: statements.map(({ text: _text, ...bullet }) => bullet),
    declinedFactIds: declined,
  };
  return {
    draft: {
      ...draft,
      experience,
      declinedFactIds: [...alreadyDeclined, ...declined],
      // Only the latest rewrites keep their record; older ones are long accepted.
      factRewrites: [...(draft.factRewrites ?? []), record].slice(-MAX_FACT_REWRITES),
      ...(draft.factRewordProposal?.proposal.id === proposal.id
        ? { factRewordProposal: undefined }
        : { factRewriteProposal: undefined }),
    },
    record,
    statements,
  };
}

/** The rewrite records are the server's: a client save neither drops nor forges them. */
export function withStoredFactRewrites(
  incoming: ResumeDraft,
  stored: ResumeDraft | undefined,
): ResumeDraft {
  const {
    factRewrites: _sent,
    factRewriteProposal: _pending,
    factRewordProposal: _reword,
    ...rest
  } = incoming;
  return {
    ...rest,
    ...(stored?.factRewrites?.length ? { factRewrites: stored.factRewrites } : {}),
    ...(stored?.factRewriteProposal ? { factRewriteProposal: stored.factRewriteProposal } : {}),
    ...(stored?.factRewordProposal ? { factRewordProposal: stored.factRewordProposal } : {}),
  };
}

/** Key of one bullet in the candidate's edits: its place and position in the proposal. */
export function bulletKey(experienceId: string, index: number): string {
  return `${experienceId}#${index}`;
}

export class InvalidBulletEditError extends Error {}

/** The candidate's «Изменить» (new text) and «Убрать» (null) applied to the proposal. */
export function withBulletEdits(
  proposal: FactRewriteProposal,
  edits: Readonly<Record<string, string | null>>,
): FactRewriteProposal {
  const keys = new Set(
    proposal.places.flatMap((place) =>
      place.bullets.map((_, i) => bulletKey(place.experienceId, i)),
    ),
  );
  for (const [key, text] of Object.entries(edits)) {
    if (!keys.has(key)) throw new InvalidBulletEditError('unknown_bullet');
    const clean = text === null ? null : cleanBulletText(text);
    if (clean !== null && (clean.length < 2 || clean.length > MAX_BULLET_LENGTH)) {
      throw new InvalidBulletEditError('bullet_length');
    }
  }
  const places = proposal.places
    .map((place) => ({
      experienceId: place.experienceId,
      bullets: place.bullets.flatMap((bullet, i) => {
        const key = bulletKey(place.experienceId, i);
        if (!(key in edits)) return [bullet];
        const text = edits[key];
        return text === null || text === undefined
          ? []
          : [{ ...bullet, text: cleanBulletText(text) }];
      }),
    }))
    .filter((place) => place.bullets.length > 0);
  const used = new Set(places.flatMap((place) => place.bullets.flatMap((b) => b.sourceFactIds)));
  return {
    ...proposal,
    places,
    leftOutFactIds: proposal.sourceFactIds.filter((factId) => !used.has(factId)),
  };
}

/** Keeps only the named bullets; the facts of the others stay on offer (o07). */
export function withOnlyBullets(
  proposal: FactRewriteProposal,
  keys: readonly string[],
): FactRewriteProposal {
  const wanted = new Set(keys);
  const places = proposal.places
    .map((place) => ({
      ...place,
      bullets: place.bullets.filter((_, i) => wanted.has(bulletKey(place.experienceId, i))),
    }))
    .filter((place) => place.bullets.length > 0);
  const kept = places.flatMap((place) => place.bullets);
  if (kept.length !== wanted.size) throw new InvalidBulletEditError('unknown_bullet');
  return {
    ...proposal,
    places,
    leftOutFactIds: [],
    sourceFactIds: [...new Set(kept.flatMap((bullet) => bullet.sourceFactIds))],
  };
}

/** Takes the rewrite's bullets out and offers the facts it declined again. */
export function revertFactRewrite(
  draft: ResumeDraft,
  rewriteId: string,
): { readonly draft: ResumeDraft; readonly bulletMemoryIds: readonly string[] } | null {
  const record = (draft.factRewrites ?? []).find((rewrite) => rewrite.id === rewriteId);
  if (!record) return null;
  const removed = new Set(record.bullets.map((bullet) => bullet.memoryId));
  // B786: a reworded line comes back where its replacement stood.
  const back = new Map(
    record.bullets.flatMap(({ memoryId, replacedMemoryId }) =>
      replacedMemoryId ? [[memoryId, replacedMemoryId] as const] : [],
    ),
  );
  const restored = new Set(record.declinedFactIds);
  return {
    draft: {
      ...draft,
      experience: draft.experience.map((entry) =>
        entry.bulletMemoryIds.some((id) => removed.has(id))
          ? {
              ...entry,
              bulletMemoryIds: entry.bulletMemoryIds.flatMap((id) => {
                const old = back.get(id);
                if (old) return [old];
                return removed.has(id) ? [] : [id];
              }),
            }
          : entry,
      ),
      declinedFactIds: (draft.declinedFactIds ?? []).filter((id) => !restored.has(id)),
      factRewrites: (draft.factRewrites ?? []).filter((rewrite) => rewrite.id !== rewriteId),
    },
    bulletMemoryIds: [...removed],
  };
}

/** Memory id → when a still-present rewrite wrote it: these facts read «консультант». */
export function factRewriteEdits(
  draft: ResumeDraft | undefined,
): { readonly appliedChronologyMemoryId: string; readonly createdAt: string }[] {
  return (draft?.factRewrites ?? []).flatMap((rewrite) =>
    rewrite.bullets.map((bullet) => ({
      appliedChronologyMemoryId: bullet.memoryId,
      createdAt: rewrite.appliedAt,
    })),
  );
}
