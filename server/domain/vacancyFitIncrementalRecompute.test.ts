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

  it('a new fact no open requirement could use costs no call and gives the full-recount percent', async () => {
    const { runtime, client, fitCalls } = setup();
    await run(runtime, client, input(VACANCIES[0]!, BASE_FACTS));
    const facts = [...BASE_FACTS, fact('f-hobby', 'Grows tomatoes on a balcony')];
    const result = await run(runtime, client, input(VACANCIES[0]!, facts));
    expect(fitCalls()).toBe(1);
    expect(percentOf(result)).toEqual(percentOf(await fresh(input(VACANCIES[0]!, facts))));
    expect(runtime.fit.answeredBy(resolved(runtime, input(VACANCIES[0]!, facts)))).toBe('stored answer');
  });

  it('a new fact that names an open requirement goes to the model, and the percent rises like a full recount', async () => {
    const { runtime, client, fitCalls } = setup();
    const before = await run(runtime, client, input(VACANCIES[0]!, BASE_FACTS));
    const facts = [...BASE_FACTS, fact('f-k8s', 'Ran Kubernetes clusters for the platform team')];
    const result = await run(runtime, client, input(VACANCIES[0]!, facts));
    expect(fitCalls()).toBe(2);
    expect(result!.coveragePercent!).toBeGreaterThan(before!.coveragePercent!);
    expect(percentOf(result)).toEqual(percentOf(await fresh(input(VACANCIES[0]!, facts))));
  });

  it('removing a fact the answer cites goes to the model; removing one it does not cite does not', async () => {
    const { runtime, client, fitCalls } = setup();
    await run(runtime, client, input(VACANCIES[0]!, BASE_FACTS));
    const withoutChess = BASE_FACTS.filter((item) => item.id !== 'f-chess');
    expect(percentOf(await run(runtime, client, input(VACANCIES[0]!, withoutChess)))).toEqual(percentOf(await fresh(input(VACANCIES[0]!, withoutChess))));
    expect(fitCalls()).toBe(1);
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
    expect(fitCalls() - afterFirst).toBeLessThan(fullCalls);
  });
});
