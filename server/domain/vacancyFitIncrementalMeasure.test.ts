import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BulkLlmClient, BulkLlmInput } from '../providers/bulkLlmClient';
import { VacancyMechanicsRuntime } from './vacancyMechanicsRuntime';
import type { VacancyFitFact, VacancyFitInput } from './vacancyFit';

/**
 * 02.12 measurement on a synthetic list: 30 vacancies of 6 requirements drawn from 14 skills, a
 * profile of 9 facts, and one typical edit at a time. The rule-based model makes a full recount the
 * reference: every incremental percent must equal it, and the calls saved are counted per edit.
 */
const SKILLS = ['TypeScript', 'Kubernetes', 'PostgreSQL', 'Leadership', 'Python', 'Airflow', 'Terraform', 'Budgeting', 'Security', 'Hiring', 'Kafka', 'Analytics', 'Procurement', 'Roadmapping'];
const CANDIDATE = 'candidate-measure';
const unknownGate = (reason: string) => ({ status: 'unknown' as const, reason });
const gates = { role: unknownGate('r'), level: unknownGate('l'), region: unknownGate('g'), workFormat: unknownGate('f'), workAuthorization: unknownGate('a') };
const fact = (id: string, statement: string): VacancyFitFact => ({ id, candidateId: CANDIDATE, kind: 'fact', status: 'confirmed', sensitive: false, sourceMessageIds: ['m'], statement });
const vacancies = Array.from({ length: 30 }, (_, at) => ({
  id: `v-${at}`,
  description: `Requirements\n${Array.from({ length: 6 }, (_, k) => `- ${SKILLS[(at * 3 + k * 5) % SKILLS.length]} practice ${at}${k}`).join('\n')}`,
}));
const BASE: readonly VacancyFitFact[] = [
  fact('a', 'Built TypeScript and Kafka services'), fact('b', 'Tuned PostgreSQL in production'), fact('c', 'Led Leadership of a team of ten'),
  fact('d', 'Wrote Python and Airflow pipelines'), fact('e', 'Owned Budgeting and Procurement'), fact('f', 'Ran Security reviews'),
  fact('g', 'Plays chess at a club'), fact('h', 'Reads history books'), fact('i', 'Hiking in the mountains'),
];

function model(): { client: BulkLlmClient; calls: () => number } {
  let calls = 0;
  const client = { complete: async (request: BulkLlmInput) => {
    if (request.task === 'vacancy-requirements') {
      const lines = request.input.split('\n').map((line) => line.replace(/^-\s*/u, '').trim()).filter((line) => line && !/^requirements$/iu.test(line));
      return { content: JSON.stringify({ requirements: lines.map((line) => ({ text: line, sourceQuote: line, origin: 'structural', label: line, kind: 'skill' })) }) };
    }
    calls += 1;
    const shown = JSON.parse(request.prefix.split('\n').pop()!) as { id: string; statement: string }[];
    const { requirements } = JSON.parse(request.input) as { requirements: { id: string; text: string }[] };
    return { content: JSON.stringify({ assessments: requirements.map((item) => {
      const word = item.text.split(' ')[0]!.toLowerCase();
      const hit = shown.find((entry) => entry.statement.toLowerCase().includes(word));
      if (!hit) return { requirementId: item.id, status: 'unknown', evidence: [] };
      const at = hit.statement.toLowerCase().indexOf(word);
      return { requirementId: item.id, status: 'matched', evidence: [{ factId: hit.id, quote: hit.statement.slice(at, at + word.length) }] };
    }) }), provider: 'test', model: 'rule' };
  } } as unknown as BulkLlmClient;
  return { client, calls: () => calls };
}

/** Slow (minutes): run by hand with OQ_MEASURE=1 [OQ_MEASURE_OUT=file]; not part of the CI run. */
describe.skipIf(!process.env.OQ_MEASURE)('measured: pairs that stop going to the model after one profile edit (02.12)', () => {
  const cleanup: Array<() => void> = [];
  afterEach(() => { for (const close of cleanup.splice(0)) close(); });
  function open() {
    const directory = mkdtempSync(join(tmpdir(), 'oq-fit-measure-'));
    const runtime = new VacancyMechanicsRuntime(join(directory, 'm.sqlite'), Buffer.alloc(32, 9), () => true);
    cleanup.push(() => { runtime.close(); rmSync(directory, { recursive: true, force: true }); });
    return { runtime, ...model() };
  }
  async function recount(runtime: VacancyMechanicsRuntime, client: BulkLlmClient, facts: readonly VacancyFitFact[]) {
    const out: Array<number | null | undefined> = [];
    for (const vacancy of vacancies) {
      const source: VacancyFitInput = { candidateId: CANDIDATE, vacancyId: vacancy.id, description: vacancy.description, requirements: [], facts, gates };
      runtime.enqueue(source);
      await runtime.runNext(client);
      const requirements = runtime.requirements.getLatest(vacancy.id, (await import('./vacancyRequirements')).vacancyDescriptionHash(vacancy.description))!.requirements;
      out.push(runtime.fit.getCache({ ...source, requirements })?.coveragePercent);
    }
    return out;
  }

  const EDITS: ReadonlyArray<readonly [string, (facts: readonly VacancyFitFact[]) => readonly VacancyFitFact[]]> = [
    ['add an unrelated fact', (facts) => [...facts, fact('n1', 'Grows tomatoes on a balcony')]],
    ['add a fact naming a skill', (facts) => [...facts, fact('n2', 'Ran Terraform modules for the platform')]],
    ['add a fact naming two skills', (facts) => [...facts, fact('n3', 'Built Kubernetes and Terraform platforms')]],
    ['edit a cited fact', (facts) => facts.map((item) => (item.id === 'b' ? fact('b', 'Tuned PostgreSQL and Kafka in production') : item))],
    ['edit an unrelated fact', (facts) => facts.map((item) => (item.id === 'g' ? fact('g', 'Plays chess and go at a club') : item))],
    ['remove an unrelated fact', (facts) => facts.filter((item) => item.id !== 'h')],
    ['remove a cited fact', (facts) => facts.filter((item) => item.id !== 'f')],
  ];

  it('every incremental percent equals the full recount; savings are counted', async () => {
    const rows: string[] = [];
    let mismatches = 0;
    for (const [name, edit] of EDITS) {
      const incremental = open();
      await recount(incremental.runtime, incremental.client, BASE);
      const before = incremental.calls();
      const edited = edit(BASE);
      const got = await recount(incremental.runtime, incremental.client, edited);
      const asked = incremental.calls() - before;
      const full = open();
      const want = await recount(full.runtime, full.client, edited);
      const fullAsked = full.calls();
      mismatches += got.filter((value, at) => value !== want[at]).length;
      rows.push(`${name.padEnd(30)} pairs=${vacancies.length} full=${fullAsked} asked=${asked} asked_again=${Math.round((asked / fullAsked) * 100)}% stopped=${Math.round((1 - asked / fullAsked) * 100)}%`);
    }
    if (process.env.OQ_MEASURE_OUT) appendFileSync(process.env.OQ_MEASURE_OUT, `${rows.join('\n')}\nmismatches=${mismatches}\n`);
    expect(mismatches).toBe(0);
  }, 300000);
});
