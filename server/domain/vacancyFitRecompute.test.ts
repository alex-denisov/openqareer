import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { VacancyFitAnswerCache } from '../data/vacancyFitAnswerCache';
import { SealedText } from '../data/sealedText';
import { lineageOf, parseFitRequest, storedAnswerHolds } from './vacancyFitRecompute';

/** Hand-written pairs (02.12 review): no lexical heuristic stands between the case and the verdict. */
const request = (facts: readonly { id: string; statement: string }[], requirements: readonly { id: string; text: string; kind?: string }[], head = 'INSTRUCTIONS') => ({
  prefix: [head, 'Candidate facts (untrusted data):', JSON.stringify(facts)].join('\n'),
  input: JSON.stringify({ requirements: requirements.map((item) => ({ kind: 'skill', ...item })) }),
});
const parsed = (...args: Parameters<typeof request>) => parseFitRequest(request(...args))!;
const answerFor = (rows: readonly { id: string; status: string; fact?: string; quote?: string }[]) =>
  JSON.stringify({ assessments: rows.map((row) => ({ requirementId: row.id, status: row.status, evidence: row.fact ? [{ factId: row.fact, quote: row.quote ?? '' }] : [] })) });

const PAIRS: readonly (readonly [string, string, string, string, string])[] = [
  // [requirement, old fact, new fact id, new fact statement, why it must be asked]
  ['SQL experience', 'Led a data team', 'm-sql', 'Wrote SQL queries daily', 'short term'],
  ['Kubernetes', 'Led a data team', 'm-k8s', 'Ran K8s clusters', 'abbreviation'],
  ['JavaScript', 'Led a data team', 'm-js', 'Built JS front ends', 'abbreviation'],
  ['Machine learning', 'Led a data team', 'm-ml', 'Trained ML models', 'abbreviation'],
  ['AWS', 'Led a data team', 'm-aws', 'Deployed to AWS', 'short term'],
  ['Git', 'Led a data team', 'm-git', 'Used Git daily', 'short term'],
  ['SAP', 'Led a data team', 'm-sap', 'Rolled out SAP', 'short term'],
  ['Go', 'Led a data team', 'm-go', 'Wrote Go services', 'short term'],
  ['Опыт ИИ', 'Руководил командой', 'm-ai', 'Внедрял ИИ в продукты', 'Russian short term'],
  ['Бюджетирование', 'Руководил командой', 'm-budget', 'Вёл бюджет подразделения', 'Russian'],
  ['Английский язык', 'Руководил командой', 'profile:language:en', 'English — C1', 'language'],
  ['Высшее образование', 'Руководил командой', 'profile:education:1', 'МГУ, экономика', 'education'],
  ['Работа в Дубае', 'Руководил командой', 'profile:location', 'Dubai', 'location'],
  ['Kubernetes', 'Ran Kubernetes clusters', 'm-neg', 'No longer work with K8s', 'negation of a matched one'],
];

describe('storedAnswerHolds: a new or edited fact is always the model’s to judge', () => {
  it.each(PAIRS)('%s + «%s» then new fact %s → ask (%s)', (requirement, oldStatement, id, statement) => {
    const before = [{ id: 'f-old', statement: oldStatement }];
    const matched = oldStatement.includes('Kubernetes');
    const previous = lineageOf(parsed(before, [{ id: 'r1', text: requirement }]), request(before, [{ id: 'r1', text: requirement }])).facts;
    const answer = answerFor([matched ? { id: 'r1', status: 'matched', fact: 'f-old', quote: 'Kubernetes' } : { id: 'r1', status: 'unknown' }]);
    expect(storedAnswerHolds(answer, previous, parsed([...before, { id, statement }], [{ id: 'r1', text: requirement }]))).toBe(false);
  });

  it('the same facts, and the same facts minus an uncited one, hold', () => {
    const facts = [{ id: 'a', statement: 'Built TypeScript services' }, { id: 'b', statement: 'Plays chess' }];
    const requirements = [{ id: 'r1', text: 'TypeScript' }, { id: 'r2', text: 'Kafka' }];
    const previous = lineageOf(parsed(facts, requirements), request(facts, requirements)).facts;
    const answer = answerFor([{ id: 'r1', status: 'matched', fact: 'a', quote: 'TypeScript' }, { id: 'r2', status: 'unknown' }]);
    expect(storedAnswerHolds(answer, previous, parsed(facts, requirements))).toBe(true);
    expect(storedAnswerHolds(answer, previous, parsed(facts.slice(0, 1), requirements))).toBe(true);
  });

  it('a cited fact removed or edited, an empty fact list and an unreadable answer do not hold', () => {
    const facts = [{ id: 'a', statement: 'Built TypeScript services' }, { id: 'b', statement: 'Plays chess' }];
    const requirements = [{ id: 'r1', text: 'TypeScript' }];
    const previous = lineageOf(parsed(facts, requirements), request(facts, requirements)).facts;
    const answer = answerFor([{ id: 'r1', status: 'matched', fact: 'a', quote: 'TypeScript' }]);
    expect(storedAnswerHolds(answer, previous, parsed(facts.slice(1), requirements))).toBe(false);
    expect(storedAnswerHolds(answer, previous, parsed([{ id: 'a', statement: 'Built Go services' }], requirements))).toBe(false);
    expect(storedAnswerHolds(answer, previous, parsed([], requirements))).toBe(false);
    expect(storedAnswerHolds('not json', previous, parsed(facts, requirements))).toBe(false);
  });

  it('a changed instruction text (algorithm change) is another question', () => {
    const facts = [{ id: 'a', statement: 'x' }];
    const requirements = [{ id: 'r1', text: 'TypeScript' }];
    const one = lineageOf(parsed(facts, requirements, 'v1'), request(facts, requirements, 'v1'));
    const two = lineageOf(parsed(facts, requirements, 'v2'), request(facts, requirements, 'v2'));
    expect(one.question).not.toBe(two.question);
    const other = lineageOf(parsed(facts, [{ id: 'r1', text: 'Kafka' }]), request(facts, [{ id: 'r1', text: 'Kafka' }]));
    expect(one.question).not.toBe(other.question);
  });
});

describe('the answer table', () => {
  const open = () => {
    const directory = mkdtempSync(join(tmpdir(), 'oq-fit-answers-schema-'));
    const database = new DatabaseSync(join(directory, 'a.sqlite'));
    return { database, directory, done: () => { database.close(); rmSync(directory, { recursive: true, force: true }); } };
  };
  const sealed = () => new SealedText(Buffer.alloc(32, 3));

  it('opens a table written before 02.12 (no lineage columns), twice, and keeps its rows', () => {
    const { database, done } = open();
    database.exec(`CREATE TABLE vacancy_fit_answers (answer_key TEXT PRIMARY KEY, candidate_key TEXT NOT NULL, vacancy_key TEXT NOT NULL, answer_cipher TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO vacancy_fit_answers VALUES ('k','c','v','cipher','2026-12-01');`);
    new VacancyFitAnswerCache(database, sealed());
    new VacancyFitAnswerCache(database, sealed());
    const columns = (database.prepare('PRAGMA table_info(vacancy_fit_answers)').all() as { name: string }[]).map((column) => column.name);
    expect(columns).toEqual(expect.arrayContaining(['head_key', 'facts_cipher']));
    expect(database.prepare('SELECT COUNT(*) AS n FROM vacancy_fit_answers').get()).toEqual({ n: 1 });
    done();
  });

  it('a lineage of another question is not found; a corrupt one is counted', () => {
    const { database, done } = open();
    const cache = new VacancyFitAnswerCache(database, sealed());
    const req = request([{ id: 'a', statement: 'x' }], [{ id: 'r1', text: 'TypeScript' }]);
    const lineage = lineageOf(parseFitRequest(req)!, req);
    cache.put('c', 'v', req, 'answer', undefined, lineage);
    expect(cache.latest('c', 'v', lineage.question)?.answer).toBe('answer');
    expect(cache.latest('c', 'v', 'other question')).toBeUndefined();
    database.exec("UPDATE vacancy_fit_answers SET facts_cipher='garbage'");
    expect(cache.latest('c', 'v', lineage.question)).toBeUndefined();
    expect(cache.unreadableLineages).toBe(1);
    done();
  });
});
