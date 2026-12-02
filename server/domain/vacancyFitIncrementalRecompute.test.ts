import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BulkLlmClient, BulkLlmInput } from '../providers/bulkLlmClient';
import { VacancyMechanicsRuntime } from './vacancyMechanicsRuntime';
import type { VacancyFitFact, VacancyFitInput } from './vacancyFit';
import { vacancyDescriptionHash } from './vacancyRequirements';

/**
 * 02.12: after a profile edit the model is asked again only for the pairs whose stored answer the
 * edit could change. The fake model is rule based (a fact meets a requirement when it names it), so a
 * full recount and an incremental one must give the same percent whatever the edit.
 */
const unknownGate = (reason: string) => ({ status: 'unknown' as const, reason });
const CANDIDATE = 'candidate-incremental';
const VACANCIES = [
  { id: 'v-ts', description: 'Requirements\n- TypeScript services\n- Kubernetes operations\n- PostgreSQL tuning\n- Team leadership' },
  { id: 'v-data', description: 'Requirements\n- Python pipelines\n- Airflow scheduling\n- PostgreSQL tuning\n- Data modelling' },
];

const fact = (id: string, statement: string): VacancyFitFact => ({ id, candidateId: CANDIDATE, kind: 'fact', status: 'confirmed', sensitive: false, sourceMessageIds: ['m'], statement });
const BASE_FACTS = [
  fact('f-ts', 'Built TypeScript services for five years'),
  fact('f-sql', 'Tuned PostgreSQL clusters in production'),
  fact('f-chess', 'Plays chess at a club'),
];

function input(vacancy: (typeof VACANCIES)[number], facts: readonly VacancyFitFact[], overrides: Partial<VacancyFitInput> = {}): VacancyFitInput {
  return {
    candidateId: CANDIDATE, vacancyId: vacancy.id, description: vacancy.description, requirements: [], facts,
    gates: { role: unknownGate('r'), level: unknownGate('l'), region: unknownGate('g'), workFormat: unknownGate('f'), workAuthorization: unknownGate('a') },
    ...overrides,
  };
}

function ruleClient(): { client: BulkLlmClient; fitCalls: () => number } {
  let calls = 0;
  const client = { complete: async (request: BulkLlmInput) => {
    if (request.task === 'vacancy-requirements') {
      const lines = request.input.split('\n').map((line) => line.replace(/^-\s*/u, '').trim()).filter((line) => line && !/^requirements$/iu.test(line));
      return { content: JSON.stringify({ requirements: lines.map((line) => ({ text: line, sourceQuote: line, origin: 'structural', label: line, kind: 'skill' })) }) };
    }
    calls += 1;
    const shown = JSON.parse(request.prefix.split('\n').pop()!) as { id: string; statement: string }[];
    const { requirements } = JSON.parse(request.input) as { requirements: { id: string; text: string }[] };
    const assessments = requirements.map((item) => {
      const word = item.text.split(' ')[0]!.toLowerCase();
      const hit = shown.find((entry) => entry.statement.toLowerCase().includes(word));
      if (!hit) return { requirementId: item.id, status: 'unknown', evidence: [] };
      const at = hit.statement.toLowerCase().indexOf(word);
      return { requirementId: item.id, status: 'matched', evidence: [{ factId: hit.id, quote: hit.statement.slice(at, at + word.length) }] };
    });
    return { content: JSON.stringify({ assessments }), provider: 'test', model: 'rule' };
  } } as unknown as BulkLlmClient;
  return { client, fitCalls: () => calls };
}

describe('a profile edit asks the model only for the pairs it could change (02.12)', () => {
  const cleanup: Array<() => void> = [];
  afterEach(() => { for (const close of cleanup.splice(0)) close(); });
  function setup() {
    const directory = mkdtempSync(join(tmpdir(), 'oq-fit-incremental-'));
    const runtime = new VacancyMechanicsRuntime(join(directory, 'm.sqlite'), Buffer.alloc(32, 7), () => true);
    cleanup.push(() => { runtime.close(); rmSync(directory, { recursive: true, force: true }); });
    return { runtime, ...ruleClient() };
  }
  const resolved = (runtime: VacancyMechanicsRuntime, source: VacancyFitInput) => ({
    ...source, requirements: runtime.requirements.getLatest(source.vacancyId, vacancyDescriptionHash(source.description))!.requirements,
  });
  async function run(runtime: VacancyMechanicsRuntime, client: BulkLlmClient, source: VacancyFitInput) {
    runtime.enqueue(source);
    await runtime.runNext(client);
    return runtime.fit.getCache(resolved(runtime, source));
  }
  /** The percent a runtime with no stored answers gives for the same input. */
  async function fresh(source: VacancyFitInput) {
    const other = setup();
    return run(other.runtime, other.client, source);
  }
  const percentOf = (result: Awaited<ReturnType<typeof run>>) => ({ percent: result?.coveragePercent, coverage: result?.coverage, statuses: result?.assessments.map((item) => [item.requirementId.length > 0, item.status]) });

  it('any added fact goes to the model, even an unrelated one (a lexical guess misses K8s, ML, ИИ, negations)', async () => {
    const { runtime, client, fitCalls } = setup();
    const before = await run(runtime, client, input(VACANCIES[0]!, BASE_FACTS));
    const hobby = [...BASE_FACTS, fact('f-hobby', 'Grows tomatoes on a balcony')];
    expect(percentOf(await run(runtime, client, input(VACANCIES[0]!, hobby)))).toEqual(percentOf(await fresh(input(VACANCIES[0]!, hobby))));
    expect(fitCalls()).toBe(2);
    const facts = [...hobby, fact('f-k8s', 'Ran Kubernetes clusters for the platform team')];
    const result = await run(runtime, client, input(VACANCIES[0]!, facts));
    expect(fitCalls()).toBe(3);
    expect(result!.coveragePercent!).toBeGreaterThan(before!.coveragePercent!);
    expect(percentOf(result)).toEqual(percentOf(await fresh(input(VACANCIES[0]!, facts))));
  });

  it('removing a fact the answer cites goes to the model; removing one it does not cite does not', async () => {
    const { runtime, client, fitCalls } = setup();
    await run(runtime, client, input(VACANCIES[0]!, BASE_FACTS));
    const withoutChess = BASE_FACTS.filter((item) => item.id !== 'f-chess');
    expect(percentOf(await run(runtime, client, input(VACANCIES[0]!, withoutChess)))).toEqual(percentOf(await fresh(input(VACANCIES[0]!, withoutChess))));
    expect(fitCalls()).toBe(1);
    expect(runtime.fit.answeredBy(resolved(runtime, input(VACANCIES[0]!, withoutChess)))).toBe('stored answer');
    const withoutSql = withoutChess.filter((item) => item.id !== 'f-sql');
    const result = await run(runtime, client, input(VACANCIES[0]!, withoutSql));
    expect(fitCalls()).toBe(2);
    expect(percentOf(result)).toEqual(percentOf(await fresh(input(VACANCIES[0]!, withoutSql))));
  });

  it('a changed cited fact goes to the model', async () => {
    const { runtime, client, fitCalls } = setup();
    await run(runtime, client, input(VACANCIES[0]!, BASE_FACTS));
    const facts = BASE_FACTS.map((item) => (item.id === 'f-ts' ? fact('f-ts', 'Built Go services for five years') : item));
    const result = await run(runtime, client, input(VACANCIES[0]!, facts));
    expect(fitCalls()).toBe(2);
    expect(percentOf(result)).toEqual(percentOf(await fresh(input(VACANCIES[0]!, facts))));
  });

  it('a gate change and a checked fact need no call', async () => {
    const { runtime, client, fitCalls } = setup();
    const first = input(VACANCIES[0]!, BASE_FACTS);
    await run(runtime, client, first);
    const changed = input(VACANCIES[0]!, BASE_FACTS, { checkedFactIds: ['f-ts'], gates: { ...first.gates, region: { status: 'matched', reason: 'ok' } } });
    const result = await run(runtime, client, changed);
    expect(fitCalls()).toBe(1);
    expect(result?.gates.region.status).toBe('matched');
  });

  it('a new vacancy, and a pair with no stored answer, go to the model', async () => {
    const { runtime, client, fitCalls } = setup();
    await run(runtime, client, input(VACANCIES[0]!, BASE_FACTS));
    await run(runtime, client, input(VACANCIES[1]!, BASE_FACTS));
    expect(fitCalls()).toBe(2);
    // a row stored before lineage was kept (no head key) is asked again, never trusted
    runtime.database.exec('UPDATE vacancy_fit_answers SET head_key=NULL, facts_cipher=NULL');
    const facts = [...BASE_FACTS, fact('f-hobby', 'Grows tomatoes on a balcony')];
    await run(runtime, client, input(VACANCIES[0]!, facts));
    expect(fitCalls()).toBe(3);
  });

  it('a changed vacancy text (new requirements) goes to the model', async () => {
    const { runtime, client, fitCalls } = setup();
    await run(runtime, client, input(VACANCIES[0]!, BASE_FACTS));
    const edited = { id: VACANCIES[0]!.id, description: `${VACANCIES[0]!.description}\n- Terraform modules` };
    await run(runtime, client, input(edited, BASE_FACTS));
    expect(fitCalls()).toBe(2);
  });

  it('equivalence: a chain of profile edits gives the full-recount percent on every pair, with fewer calls', async () => {
    const { runtime, client, fitCalls } = setup();
    const edits: ReadonlyArray<(facts: readonly VacancyFitFact[]) => readonly VacancyFitFact[]> = [
      (facts) => [...facts, fact('f-hobby', 'Grows tomatoes on a balcony')],
      (facts) => [...facts, fact('f-k8s', 'Ran Kubernetes clusters for the platform team')],
      (facts) => facts.filter((item) => item.id !== 'f-chess'),
      (facts) => [...facts, fact('f-py', 'Wrote Python pipelines and Airflow schedules')],
      (facts) => facts.map((item) => (item.id === 'f-sql' ? fact('f-sql', 'Tuned PostgreSQL clusters and leadership of a DBA team') : item)),
      (facts) => facts.filter((item) => item.id !== 'f-hobby'),
    ];
    let facts: readonly VacancyFitFact[] = BASE_FACTS;
    for (const vacancy of VACANCIES) await run(runtime, client, input(vacancy, facts));
    const afterFirst = fitCalls();
    let fullCalls = 0;
    const mismatches: string[] = [];
    for (const [step, edit] of edits.entries()) {
      facts = edit(facts);
      for (const vacancy of VACANCIES) {
        const incremental = await run(runtime, client, input(vacancy, facts));
        const other = setup();
        const full = await run(other.runtime, other.client, input(vacancy, facts));
        fullCalls += other.fitCalls();
        if (JSON.stringify(percentOf(incremental)) !== JSON.stringify(percentOf(full))) mismatches.push(`${step}:${vacancy.id}`);
      }
    }
    expect(mismatches).toEqual([]);
    expect(fitCalls() - afterFirst).toBeLessThanOrEqual(fullCalls);
  });

  it('several reuses in a row stay equal to a full recount and keep one row per pair', async () => {
    const { runtime, client, fitCalls } = setup();
    let facts: readonly VacancyFitFact[] = [...BASE_FACTS, fact('x1', 'Reads history books'), fact('x2', 'Hiking in the mountains')];
    await run(runtime, client, input(VACANCIES[0]!, facts));
    for (const removed of ['x1', 'x2', 'f-chess']) {
      facts = facts.filter((item) => item.id !== removed);
      expect(percentOf(await run(runtime, client, input(VACANCIES[0]!, facts)))).toEqual(percentOf(await fresh(input(VACANCIES[0]!, facts))));
    }
    expect(fitCalls()).toBe(1);
    expect(runtime.database.prepare('SELECT COUNT(*) AS n FROM vacancy_fit_answers').get()).toEqual({ n: 1 });
  });

  it('a reuse never vouches for a fact the model did not read: a fact added later is still new', async () => {
    const { runtime, client, fitCalls } = setup();
    await run(runtime, client, input(VACANCIES[0]!, BASE_FACTS));
    const added = [...BASE_FACTS, fact('f-late', 'Ran Kubernetes clusters')];
    await run(runtime, client, input(VACANCIES[0]!, added));
    expect(fitCalls()).toBe(2);
    // the model read f-late at call 2; removing an unrelated fact now is a reuse of that answer
    await run(runtime, client, input(VACANCIES[0]!, added.filter((item) => item.id !== 'f-chess')));
    expect(fitCalls()).toBe(2);
  });

  it('an unreadable lineage is counted and the pair is asked again', async () => {
    const { runtime, client, fitCalls } = setup();
    await run(runtime, client, input(VACANCIES[0]!, BASE_FACTS));
    runtime.database.exec("UPDATE vacancy_fit_answers SET facts_cipher='garbage'");
    await run(runtime, client, input(VACANCIES[0]!, BASE_FACTS.filter((item) => item.id !== 'f-chess')));
    expect(fitCalls()).toBe(2);
    expect(runtime.takeStats().modelIssues.lineage_unreadable).toBe(1);
  });

  it('a vacancy forgotten or a candidate deleted leaves no answer with lineage', async () => {
    const { runtime, client } = setup();
    await run(runtime, client, input(VACANCIES[0]!, BASE_FACTS));
    runtime.fit.forgetVacancy(CANDIDATE, VACANCIES[0]!.id);
    expect(runtime.database.prepare('SELECT COUNT(*) AS n FROM vacancy_fit_answers').get()).toEqual({ n: 0 });
    await run(runtime, client, input(VACANCIES[0]!, BASE_FACTS));
    runtime.fit.deleteCandidate(CANDIDATE);
    expect(runtime.database.prepare('SELECT COUNT(*) AS n FROM vacancy_fit_answers').get()).toEqual({ n: 0 });
  });

  it('facts cut by the prompt budget: a cut fact changes nothing, a fact entering the prompt is asked', async () => {
    const { runtime, client, fitCalls } = setup();
    const big = (id: string, word: string) => fact(id, `${word} ${'x'.repeat(6000)}`);
    const facts = [fact('f-ts', 'Built TypeScript services'), ...['a', 'b', 'c', 'd', 'e'].map((id) => big(`p-${id}`, `Detail${id}`))];
    await run(runtime, client, input(VACANCIES[0]!, facts));
    const first = fitCalls();
    // a sixth big fact does not fit the budget: the request is the same bytes, an exact hit
    await run(runtime, client, input(VACANCIES[0]!, [...facts, big('p-f', 'Detailf')]));
    expect(fitCalls()).toBe(first);
    // a short fact fits: the prompt changed
    await run(runtime, client, input(VACANCIES[0]!, [...facts, fact('f-short', 'Short note')]));
    expect(fitCalls()).toBe(first + 1);
  });
});
