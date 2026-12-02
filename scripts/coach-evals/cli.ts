import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { compareReports, hasRegression } from './compare';
import { EVAL_CONFIG } from './config';
import { CONVERSATIONS } from './conversations';
import { runEval } from './evalRun';
import { buildLiveJudge, buildLiveProvider } from './liveClients';
import { smokeSet } from './smoke';
import { renderComparison, renderReport } from './report';
import type { ConversationSpec, EvalReport } from './types';

const USAGE = `Эвалы консультанта.
  npm run coach:eval                       записанные ответы, без сети
  npm run coach:eval -- --live             живые вызовы OpenRouter (платно)
  npm run coach:eval -- --compare a.json b.json
Флаги: --label имя  --out файл.json  --repeats N  --budget USD  --model id
       --smoke (по одной беседе на сценарий)  --scenario имя  --id id-беседы  --no-judge`;

function readReport(file: string): EvalReport {
  return JSON.parse(readFileSync(file, 'utf8')) as EvalReport;
}

type CliValues = ReturnType<typeof parseCli>['values'];

function parseCli() {
  return parseArgs({
    allowPositionals: true,
    options: {
      live: { type: 'boolean', default: false },
      compare: { type: 'boolean', default: false },
      smoke: { type: 'boolean', default: false },
      'no-judge': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
      label: { type: 'string' },
      out: { type: 'string' },
      repeats: { type: 'string' },
      budget: { type: 'string' },
      model: { type: 'string' },
      scenario: { type: 'string' },
      id: { type: 'string' },
    },
  });
}

function compareFiles(positionals: readonly string[]): number {
  const [beforeFile, afterFile] = positionals;
  if (!beforeFile || !afterFile) throw new Error('--compare нужны два файла: a.json b.json');
  const before = readReport(beforeFile);
  const after = readReport(afterFile);
  process.stdout.write(`${renderComparison(before, after)}\n`);
  return hasRegression(compareReports(before, after)) ? 1 : 0;
}

function selectConversations(values: CliValues): readonly ConversationSpec[] {
  let specs: readonly ConversationSpec[] = CONVERSATIONS;
  if (values.scenario) specs = specs.filter((spec) => spec.scenario === values.scenario);
  if (values.id) specs = specs.filter((spec) => spec.id === values.id);
  if (values.smoke) specs = smokeSet(specs);
  if (specs.length === 0) throw new Error('под фильтр не подошла ни одна беседа');
  return specs;
}

async function runFromFlags(values: CliValues): Promise<void> {
  const live = values.live;
  const model = values.model ?? EVAL_CONFIG.defaultModel;
  if (live && !(EVAL_CONFIG.allowedModels as readonly string[]).includes(model)) {
    throw new Error(`модель ${model} не из цепочки эвалов`);
  }
  const repeats = values.repeats ? Number(values.repeats) : live ? EVAL_CONFIG.liveRepeats : 1;
  const budget = values.budget ? Number(values.budget) : EVAL_CONFIG.maxBudgetUsd;
  if (!Number.isInteger(repeats) || repeats < 1) throw new Error('--repeats: целое от 1');
  if (!Number.isFinite(budget) || budget <= 0) throw new Error('--budget: число больше нуля');
  const report = await runEval({
    label: values.label ?? (live ? model : 'recorded-baseline'),
    mode: live ? 'live' : 'recorded',
    model: live ? model : null,
    repeats,
    conversations: selectConversations(values),
    ...(live
      ? {
          providerFor: () => buildLiveProvider(model),
          maxBudgetUsd: budget,
          ...(values['no-judge'] ? {} : { judge: buildLiveJudge(EVAL_CONFIG.judgeModel) }),
        }
      : {}),
  });
  if (values.out) writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${renderReport(report)}\n`);
}

async function main(): Promise<number> {
  const { values, positionals } = parseCli();
  if (values.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (values.compare) return compareFiles(positionals);
  await runFromFlags(values);
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  },
);
