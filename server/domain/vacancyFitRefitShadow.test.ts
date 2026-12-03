import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BulkLlmClient, BulkLlmInput } from '../providers/bulkLlmClient';
import { VacancyMechanicsRuntime } from './vacancyMechanicsRuntime';
import type { VacancyFitFact, VacancyFitInput } from './vacancyFit';
import { refitReason } from './vacancyFitRefitReason';
import { lineageOf, parseFitRequest } from './vacancyFitRecompute';
import { vacancyDescriptionHash } from './vacancyRequirements';
import { emptyVacancyMechanicsStats, formatVacancyMechanicsStats } from './vacancyMechanicsStats';

const unknownGate = (reason: string) => ({ status: 'unknown' as const, reason });
const CANDIDATE = 'candidate-shadow';
const DESCRIPTION = 'Requirements\n- TypeScript services\n- Kubernetes operations\n- PostgreSQL tuning\n- Team leadership';
const fact = (id: string, statement: string): VacancyFitFact => ({ id, candidateId: CANDIDATE, kind: 'fact', status: 'confirmed', sensitive: false, sourceMessageIds: ['m'], statement });
const BASE = [fact('f-ts', 'Built TypeScript services'), fact('f-sql', 'Tuned PostgreSQL clusters'), fact('f-chess', 'Plays chess')];
const input = (facts: readonly VacancyFitFact[], overrides: Partial<VacancyFitInput> = {}): VacancyFitInput => ({
  candidateId: CANDIDATE, vacancyId: 'v-shadow', description: DESCRIPTION, requirements: [], facts,
  gates: { role: unknownGate('r'), level: unknownGate('l'), region: unknownGate('g'), workFormat: unknownGate('f'), workAuthorization: unknownGate('a') },
  ...overrides,
});

interface Seen { readonly task: string; readonly prefix: string; readonly input: string; readonly firstLane?: string; readonly patientVertex?: boolean }
function client(options: { shortAnswer?: (requirements: { id: string }[]) => string; shortFails?: boolean } = {}) {
  const seen: Seen[] = [];
  const answer = (request: BulkLlmInput) => {
    const shown = JSON.parse(request.prefix.split('\n').pop()!) as { id: string; statement: string }[];
    const { requirements } = JSON.parse(request.input) as { requirements: { id: string; text: string }[] };
    return JSON.stringify({ assessments: requirements.map((item) => {
      const word = item.text.split(' ')[0]!.toLowerCase();
      const hit = shown.find((entry) => entry.statement.toLowerCase().includes(word));
      if (!hit) return { requirementId: item.id, status: 'unknown', evidence: [] };
      const at = hit.statement.toLowerCase().indexOf(word);
      return { requirementId: item.id, status: 'matched', evidence: [{ factId: hit.id, quote: hit.statement.slice(at, at + word.length) }] };
    }) });
  };
  const fake = { complete: async (request: BulkLlmInput) => {
    if (request.task === 'vacancy-requirements') {
      const lines = request.input.split('\n').map((line) => line.replace(/^-\s*/u, '').trim()).filter((line) => line && !/^requirements$/iu.test(line));
      return { content: JSON.stringify({ requirements: lines.map((line) => ({ text: line, sourceQuote: line, origin: 'structural', label: line, kind: 'skill' })) }) };
    }
    seen.push({ task: request.task, prefix: request.prefix, input: request.input, firstLane: request.firstLane, patientVertex: request.patientVertex });
    if (request.task === 'vacancy-fit-shadow') {
      if (options.shortFails) throw new Error('short call failed');
      const { requirements } = JSON.parse(request.input) as { requirements: { id: string }[] };
      return { content: options.shortAnswer?.(requirements) ?? answer(request), provider: 'test', model: 'rule', usage: { cost: 0, promptTokens: 40, cachedTokens: 0, completionTokens: 10 } };
    }
    return { content: answer(request), provider: 'test', model: 'rule', usage: { cost: 0, promptTokens: 400, cachedTokens: 0, completionTokens: 60 } };
  } } as unknown as BulkLlmClient;
  return { fake, seen, fullCalls: () => seen.filter((item) => item.task === 'vacancy-fit').length };
}

describe('fit re-ask reasons and the shadow of the incremental question (02.12)', () => {
  const cleanup: Array<() => void> = [];
  const saved = { ...process.env };
  beforeEach(() => { delete process.env.OPENQAREER_FIT_SHADOW_PERCENT; delete process.env.OPENQAREER_FIT_SHADOW_DAY_LIMIT; });
  afterEach(() => { for (const close of cleanup.splice(0)) close(); process.env = { ...saved }; });
  function setup() {
    const directory = mkdtempSync(join(tmpdir(), 'oq-fit-shadow-'));
    const runtime = new VacancyMechanicsRuntime(join(directory, 'm.sqlite'), Buffer.alloc(32, 5), () => true);
    cleanup.push(() => { runtime.close(); rmSync(directory, { recursive: true, force: true }); });
    return runtime;
  }
  async function run(runtime: VacancyMechanicsRuntime, fake: BulkLlmClient, source: VacancyFitInput) {
    runtime.enqueue(source);
    await runtime.runNext(fake);
    return runtime.fit.getCache({ ...source, requirements: runtime.requirements.getLatest(source.vacancyId, vacancyDescriptionHash(source.description))!.requirements });
  }

  it('counts one reason per pair: new vacancy, added, edited, removed (cited or not), exact, changed requirements', async () => {
    const runtime = setup(); const { fake } = client();
    const reasons = async (source: VacancyFitInput) => { await run(runtime, fake, source); return runtime.takeStats().fitReasons; };
    expect(await reasons(input(BASE))).toEqual({ new_vacancy: 1 });
    expect(await reasons(input([...BASE, fact('f-new', 'Grows tomatoes')]))).toEqual({ fact_added: 1 });
    const added = [...BASE, fact('f-new', 'Grows tomatoes')];
    expect(await reasons(input(added.map((item) => (item.id === 'f-chess' ? fact('f-chess', 'Plays go') : item))))).toEqual({ fact_changed: 1 });
    const edited = added.map((item) => (item.id === 'f-chess' ? fact('f-chess', 'Plays go') : item));
    expect(await reasons(input(edited.filter((item) => item.id !== 'f-new')))).toEqual({ stored_after_removal: 1 });
    expect(await reasons(input(edited.filter((item) => item.id !== 'f-new'), { checkedFactIds: ['f-ts'] }))).toEqual({ stored_exact: 1 });
    const trimmed = edited.filter((item) => item.id !== 'f-new');
    expect(await reasons(input(trimmed.map((item) => (item.id === 'f-ts' ? fact('f-ts', 'Built Go services') : item))))).toEqual({ cited_fact_changed: 1 });
    expect(await reasons(input(trimmed.filter((item) => item.id !== 'f-sql')))).toEqual({ cited_fact_removed: 1 });
    expect(await reasons(input(trimmed, { description: `${DESCRIPTION}\n- Terraform modules` }))).toEqual({ requirements_changed: 1 });
  });

  it('reason classes without lineage, with another instruction text, and with an unreadable lineage', () => {
    const request = { prefix: ['H1', 'Candidate facts (untrusted data):', '[{"id":"a","statement":"x"}]'].join('\n'), input: '{"requirements":[{"id":"r","text":"t"}]}' };
    const parsed = parseFitRequest(request)!;
    const lineage = lineageOf(parsed, request);
    expect(refitReason(parsed, lineage, undefined, () => 'legacy')).toBe('no_lineage');
    expect(refitReason(parsed, lineage, undefined, () => 'unreadable')).toBe('lineage_unreadable');
    expect(refitReason(parsed, lineage, undefined, () => ({ question: 'q', head: 'another instruction digest' }))).toBe('instructions_changed');
    expect(refitReason(parsed, lineage, undefined, () => ({ question: 'q', head: lineage.head }))).toBe('requirements_changed');
  });

  it('shadow is off by default: no short call, no shadow counters', async () => {
    const runtime = setup(); const { fake, seen } = client();
    await run(runtime, fake, input(BASE));
    await run(runtime, fake, input([...BASE, fact('f-k8s', 'Ran Kubernetes clusters')]));
    expect(seen.some((item) => item.task === 'vacancy-fit-shadow')).toBe(false);
    expect(runtime.takeStats().shadow.pairs).toBe(0);
  });

  it('shadow on: a short question carries only the open requirements and the new facts; the percent is the full answer’s', async () => {
    process.env.OPENQAREER_FIT_SHADOW_PERCENT = '100';
    const runtime = setup(); const { fake, seen } = client();
    await run(runtime, fake, input(BASE));
    runtime.takeStats();
    const facts = [...BASE, fact('f-k8s', 'Ran Kubernetes clusters')];
    const shadowed = await run(runtime, fake, input(facts));
    const short = seen.find((item) => item.task === 'vacancy-fit-shadow')!;
    expect(short.prefix).toContain('Ran Kubernetes clusters');
    expect(short.prefix).not.toContain('Built TypeScript services');
    const asked = (JSON.parse(short.input) as { requirements: { text: string }[] }).requirements.map((item) => item.text);
    expect(asked).toEqual(['Kubernetes operations', 'Team leadership']);
    const stats = runtime.takeStats().shadow;
    expect(stats).toMatchObject({ pairs: 1, matched: 1, mismatched: 0, requirements: 2, unaskedDrift: 0, tokensFull: 460, tokensShort: 50 });
    // same percent as a runtime that never ran the shadow
    delete process.env.OPENQAREER_FIT_SHADOW_PERCENT;
    const other = setup(); const { fake: plain } = client();
    expect((await run(other, plain, input(facts)))?.coveragePercent).toBe(shadowed?.coveragePercent);
  });

  it('a short answer that disagrees is counted as a mismatch and changes nothing', async () => {
    process.env.OPENQAREER_FIT_SHADOW_PERCENT = '100';
    const runtime = setup(); const { fake } = client({ shortAnswer: (requirements) => JSON.stringify({ assessments: requirements.map((item) => ({ requirementId: item.id, status: 'unknown', evidence: [] })) }) });
    await run(runtime, fake, input(BASE));
    runtime.takeStats();
    await run(runtime, fake, input([...BASE, fact('f-k8s', 'Ran Kubernetes clusters')]));
    expect(runtime.takeStats().shadow).toMatchObject({ pairs: 1, matched: 0, mismatched: 1 });
  });

  it('a failing short call costs nothing but itself; the day limit stops further shadow calls', async () => {
    process.env.OPENQAREER_FIT_SHADOW_PERCENT = '100';
    const failing = setup(); const broken = client({ shortFails: true });
    await run(failing, broken.fake, input(BASE));
    expect(await run(failing, broken.fake, input([...BASE, fact('f-k8s', 'Ran Kubernetes clusters')]))).toBeDefined();
    const failedStats = failing.takeStats();
    expect(failedStats.shadow.pairs).toBe(0);
    expect(failedStats.shadowFailed).toEqual({ call_failed: 1 });
    // the failed shadow call is not a worker call: the two full calls and the requirement reads are all that is counted
    expect(failedStats.llmFailed).toBe(0);

    process.env.OPENQAREER_FIT_SHADOW_DAY_LIMIT = '1';
    const runtime = setup(); const { fake, seen } = client();
    for (const id of ['v1', 'v2']) await run(runtime, fake, input(BASE, { vacancyId: id }));
    for (const id of ['v1', 'v2']) await run(runtime, fake, input([...BASE, fact('f-k8s', 'Ran Kubernetes clusters')], { vacancyId: id }));
    expect(seen.filter((item) => item.task === 'vacancy-fit-shadow')).toHaveLength(1);
  });

  it('the short question goes down the same lane as the full one', async () => {
    process.env.OPENQAREER_FIT_SHADOW_PERCENT = '100';
    const runtime = setup(); const { fake, seen } = client();
    await run(runtime, fake, input(BASE));
    await run(runtime, fake, input([...BASE, fact('f-k8s', 'Ran Kubernetes clusters')]));
    const full = seen.filter((item) => item.task === 'vacancy-fit').at(-1)!;
    const short = seen.find((item) => item.task === 'vacancy-fit-shadow')!;
    expect(full.firstLane).toBeTruthy();
    expect(short.firstLane).toBe(full.firstLane);
    expect(short.patientVertex).toBe(full.patientVertex);
  });

  it('OPENQAREER_FIT_REUSE_AFTER_REMOVAL=0 sends a removal to the model again', async () => {
    const runtime = setup(); const { fake, fullCalls } = client();
    await run(runtime, fake, input(BASE));
    process.env.OPENQAREER_FIT_REUSE_AFTER_REMOVAL = '0';
    await run(runtime, fake, input(BASE.filter((item) => item.id !== 'f-chess')));
    expect(fullCalls()).toBe(2);
    process.env.OPENQAREER_FIT_REUSE_AFTER_REMOVAL = '1';
    await run(runtime, fake, input([...BASE.filter((item) => item.id !== 'f-chess'), fact('f-x', 'Reads books')]));
    expect(fullCalls()).toBe(3);
    await run(runtime, fake, input(BASE.filter((item) => item.id !== 'f-chess')));
    expect(fullCalls()).toBe(3);
  });

  it('an exact hit reads only: a lineage row is not written, a legacy row gets its lineage once', async () => {
    const runtime = setup(); const { fake } = client();
    await run(runtime, fake, input(BASE));
    const request = () => runtime.database.prepare('SELECT head_key, facts_cipher FROM vacancy_fit_answers').get() as { head_key: string | null; facts_cipher: string | null };
    const before = request();
    await run(runtime, fake, input(BASE, { checkedFactIds: ['f-ts'] }));
    expect(request()).toEqual(before);
    runtime.database.exec('UPDATE vacancy_fit_answers SET head_key=NULL, facts_cipher=NULL');
    await run(runtime, fake, input(BASE, { checkedFactIds: ['f-ts', 'f-sql'] }));
    expect(request().head_key).not.toBeNull();
  });

  it('the journal line carries counters only: no id, no text', () => {
    const stats = { ...emptyVacancyMechanicsStats(), claimed: 1, fitReasons: { fact_added: 2, stored_exact: 1 }, shadowFailed: { call_failed: 1 }, shadow: { pairs: 3, matched: 2, mismatched: 1, requirements: 5, unaskedDrift: 0, tokensFull: 900, tokensShort: 120 } };
    const line = formatVacancyMechanicsStats(stats, 60_000)!;
    expect(line).toContain('fit_reasons=fact_added:2,stored_exact:1');
    expect(line).toContain('shadow_failed=call_failed:1');
    expect(line).toContain('fit_shadow pairs=3 matched=2 mismatched=1 requirements=5 unasked_drift=0 tokens_full=900 tokens_short=120');
    expect(line).not.toMatch(/candidate|v-shadow|f-ts|[0-9a-f]{32}/u);
  });
});
