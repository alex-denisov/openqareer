import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BulkLlmClient, BulkLlmInput } from '../providers/bulkLlmClient';
import { VacancyMechanicsRuntime } from './vacancyMechanicsRuntime';
import type { VacancyFitInput } from './vacancyFit';
import { vacancyDescriptionHash } from './vacancyRequirements';
import { OWN_VACANCY_ID_PREFIX } from '../../shared/b640OwnVacancy';

const unknownGate = (reason: string) => ({ status: 'unknown' as const, reason });

function input(overrides: Partial<VacancyFitInput> = {}): VacancyFitInput {
  const candidateId = 'candidate-answer-reuse';
  return {
    candidateId, vacancyId: 'vacancy-reuse', description: 'Requirements\n- TypeScript required\n- Node services\n- SQL queries', requirements: [],
    facts: [{ id: 'fact-1', candidateId, kind: 'fact', status: 'confirmed', sensitive: false, sourceMessageIds: ['m'], statement: 'Built TypeScript services' }],
    gates: { role: unknownGate('r'), level: unknownGate('l'), region: unknownGate('g'), workFormat: unknownGate('f'), workAuthorization: unknownGate('a') },
    ...overrides,
  };
}

/** Requirement calls get the rule lines; fit calls are counted and answered from the requirement ids. */
function countingClient(): { client: BulkLlmClient; fitCalls: () => number } {
  let calls = 0;
  const client = { complete: async (request: BulkLlmInput) => {
    if (request.task === 'vacancy-requirements') {
      const lines = request.input.split('\n').map((line) => line.replace(/^-\s*/u, '').trim()).filter((line) => line && !/^requirements$/iu.test(line));
      return { content: JSON.stringify({ requirements: lines.map((line) => ({ text: line, sourceQuote: line, origin: 'structural', label: line, kind: 'skill' })) }) };
    }
    calls += 1;
    const { requirements } = JSON.parse(request.input) as { requirements: { id: string }[] };
    const quotes = ['TypeScript', 'services', 'Built'];
    return { content: JSON.stringify({ assessments: requirements.map((item, index) => ({ requirementId: item.id, status: 'matched', evidence: [{ factId: 'fact-1', quote: quotes[index % quotes.length] }] })) }), provider: 'DeepInfra', model: 'deepseek/deepseek-v4.1-flash-1017' };
  } } as unknown as BulkLlmClient;
  return { client, fitCalls: () => calls };
}

describe('a fit whose model request did not change is re-evaluated in code (01.12)', () => {
  const cleanup: Array<() => void> = [];
  afterEach(() => { for (const close of cleanup.splice(0)) close(); });
  function setup() {
    const directory = mkdtempSync(join(tmpdir(), 'oq-fit-answers-'));
    const runtime = new VacancyMechanicsRuntime(join(directory, 'm.sqlite'), Buffer.alloc(32, 4), () => true);
    cleanup.push(() => { runtime.close(); rmSync(directory, { recursive: true, force: true }); });
    return runtime;
  }
  const resolvedOf = (runtime: VacancyMechanicsRuntime, source: VacancyFitInput) => ({
    ...source, requirements: runtime.requirements.getLatest(source.vacancyId, vacancyDescriptionHash(source.description))!.requirements,
  });

  it('a confirmed fact and a gate change count a new percent with no second model call', async () => {
    const runtime = setup(); const { client, fitCalls } = countingClient();
    const first = input();
    runtime.enqueue(first);
    await runtime.runNext(client);
    expect(fitCalls()).toBe(1);

    const changed = input({ checkedFactIds: ['fact-1'], gates: { ...first.gates, region: { status: 'matched', reason: 'region confirmed' } } });
    runtime.enqueue(changed);
    await runtime.runNext(client);
    expect(fitCalls()).toBe(1);
    const result = runtime.fit.getCache(resolvedOf(runtime, changed));
    expect(result?.gates.region.status).toBe('matched');
    expect(result?.assessments.some((item) => item.checked)).toBe(true);
    expect(runtime.fit.answeredBy(resolvedOf(runtime, changed))).toBe('stored answer');
  });

  it('an edited fact the answer cites changes the request, so the model is asked again (a new unrelated fact: see vacancyFitIncrementalRecompute)', async () => {
    const runtime = setup(); const { client, fitCalls } = countingClient();
    const first = input();
    runtime.enqueue(first);
    await runtime.runNext(client);
    const facts = [{ ...first.facts[0]!, statement: 'Built TypeScript services and Go tools' }];
    runtime.enqueue(input({ facts }));
    await runtime.runNext(client);
    expect(fitCalls()).toBe(2);
  });

  it('deleting the candidate removes the stored answers', async () => {
    const runtime = setup(); const { client, fitCalls } = countingClient();
    const first = input();
    runtime.enqueue(first);
    await runtime.runNext(client);
    runtime.fit.deleteCandidate(first.candidateId);
    runtime.enqueue(input({ checkedFactIds: ['fact-1'] }));
    await runtime.runNext(client);
    expect(fitCalls()).toBe(2);
  });
  it.each(['candidate', 'vacancy'] as const)('a %s removed while the model answers leaves no stored answer behind', async (removed) => {
    const runtime = setup(); const { client } = countingClient();
    // forgetVacancy reaches the candidate's own vacancies (B676), so the vacancy is one of those.
    const source = input({ vacancyId: `${OWN_VACANCY_ID_PREFIX}reuse` });
    const removing = { complete: async (request: BulkLlmInput) => {
      if (request.task !== 'vacancy-requirements') {
        if (removed === 'candidate') runtime.fit.deleteCandidate(source.candidateId);
        else runtime.fit.forgetVacancy(source.candidateId, source.vacancyId);
      }
      return client.complete(request);
    } } as unknown as BulkLlmClient;
    runtime.enqueue(source);
    await runtime.runNext(removing);
    expect(runtime.database.prepare('SELECT COUNT(*) AS n FROM vacancy_fit_answers').get()).toEqual({ n: 0 });
  });
});
