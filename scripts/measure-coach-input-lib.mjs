// Pure aggregation for scripts/measure-coach-input.mjs (B-H0): no database, no text of any turn.

const sum = (values) => values.reduce((total, value) => total + value, 0);
const mean = (values) => (values.length ? sum(values) / values.length : 0);
export function percentile(values, fraction) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
}
const round = (value) => Math.round(value);
const groupBy = (rows, key) => {
  const groups = new Map();
  for (const row of rows) {
    const name = key(row);
    groups.set(name, [...(groups.get(name) ?? []), row]);
  }
  return groups;
};

/** `turns` rows of the app database: one line per answered turn, tokens of the stored answer. */
export function summarizeTurns(rows) {
  const done = rows.filter((row) => row.input_tokens !== null && row.output_tokens !== null);
  return [...groupBy(done, (row) => row.phase)]
    .map(([phase, items]) => ({
      phase,
      turns: items.length,
      inputMean: round(mean(items.map((row) => row.input_tokens))),
      inputP50: percentile(
        items.map((row) => row.input_tokens),
        0.5,
      ),
      inputP95: percentile(
        items.map((row) => row.input_tokens),
        0.95,
      ),
      outputMean: round(mean(items.map((row) => row.output_tokens))),
      outputP95: percentile(
        items.map((row) => row.output_tokens),
        0.95,
      ),
    }))
    .sort((a, b) => b.turns - a.turns);
}

const newestTurnKeys = (rows, limit) => {
  const keys = [];
  for (const row of [...rows].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))) {
    if (!keys.includes(row.turn_key)) keys.push(row.turn_key);
    if (keys.length >= limit) break;
  }
  return new Set(keys);
};

const blockStats = (parsed) => {
  const totals = new Map();
  for (const row of parsed) {
    for (const [block, tokens] of Object.entries(row.blocks)) {
      totals.set(block, [...(totals.get(block) ?? []), tokens]);
    }
  }
  return [...totals]
    .map(([block, values]) => ({
      block,
      callsWithBlock: values.length,
      meanWhenPresent: round(mean(values)),
      meanPerCall: round(sum(values) / parsed.length),
    }))
    .sort((a, b) => b.meanPerCall - a.meanPerCall);
};

const phaseStats = (calls) =>
  [...groupBy(calls, (row) => row.phase)]
    .map(([phase, items]) => {
      const perTurn = [...groupBy(items, (row) => row.turn_key).values()];
      const inputs = items.filter((row) => row.outcome === 'ok' && row.input_tokens !== null);
      return {
        phase,
        turns: perTurn.length,
        callsPerTurn: Number((items.length / perTurn.length).toFixed(2)),
        inputPerTurn: round(
          mean(perTurn.map((group) => sum(group.map((row) => row.input_tokens ?? 0)))),
        ),
        outputPerTurn: round(
          mean(perTurn.map((group) => sum(group.map((row) => row.output_tokens ?? 0)))),
        ),
        inputPerCall: round(mean(inputs.map((row) => row.input_tokens))),
      };
    })
    .sort((a, b) => b.turns - a.turns);

/** Ступени очереди из `attempts_json`: сколько раз ступень пробовали и чем кончилось. */
const stageStats = (calls) => {
  const stages = new Map();
  for (const call of calls) {
    for (const attempt of call.attempts_json ? JSON.parse(call.attempts_json) : []) {
      const key = `${attempt.provider}/${attempt.model ?? '?'}`;
      const stat = stages.get(key) ?? { stage: key, tried: 0, succeeded: 0, invalid: 0 };
      if (attempt.status === 'skipped') continue;
      stat.tried += 1;
      if (attempt.status === 'succeeded') stat.succeeded += 1;
      if (attempt.code === 'provider_output_invalid') stat.invalid += 1;
      stages.set(key, stat);
    }
  }
  return [...stages.values()].sort((a, b) => b.tried - a.tried);
};

const known = (rows, field) => rows.filter((row) => row[field] !== null).map((row) => row[field]);

const roleStats = (ok) =>
  [...groupBy(ok, (row) => `${row.role}${row.split ? `/${row.split}` : ''}`)].map(
    ([role, items]) => ({
      role,
      calls: items.length,
      inputMean: round(mean(known(items, 'input_tokens'))),
      outputMean: round(mean(known(items, 'output_tokens'))),
    }),
  );

const share = (rows, field, of) => {
  const usable = rows.filter((row) => row[field] !== null && row[of]);
  return usable.length
    ? sum(usable.map((row) => row[field])) / sum(usable.map((row) => row[of]))
    : null;
};

/** `coach_call_metrics` rows: one line per role call. `limit` counts turns (distinct turn_key). */
export function summarizeJournal(rows, limit = 200) {
  const keyed = rows.filter((row) => row.turn_key);
  const keys = newestTurnKeys(keyed, limit);
  const calls = keyed.filter((row) => keys.has(row.turn_key));
  const ok = calls.filter((row) => row.outcome === 'ok');
  const withUsage = ok.filter((row) => row.input_tokens !== null);
  const estimated = sum(withUsage.map((row) => row.estimated_tokens));
  return {
    turns: keys.size,
    calls: calls.length,
    failedCalls: calls.length - ok.length,
    blocks: blockStats(ok.map((row) => ({ ...row, blocks: JSON.parse(row.blocks_json) }))),
    byPhase: phaseStats(calls),
    byRole: roleStats(ok),
    cacheShare: share(ok, 'cached_input_tokens', 'input_tokens'),
    reasoningShare: share(ok, 'reasoning_tokens', 'output_tokens'),
    byStage: stageStats(calls),
    // Real prompt tokens per estimated token (the estimate is UTF-8 bytes / 4).
    realPerEstimated: estimated ? sum(withUsage.map((row) => row.input_tokens)) / estimated : null,
  };
}

const pct = (value) => (value === null ? 'нет данных' : `${(value * 100).toFixed(1)} %`);

const turnsTable = (turns) => [
  '## Токены ответов (таблица turns)',
  '',
  '| Фаза | Ходов | Вход, среднее | Вход p50 | Вход p95 | Выход, среднее | Выход p95 |',
  '|---|---:|---:|---:|---:|---:|---:|',
  ...turns.map(
    (row) =>
      `| ${row.phase} | ${row.turns} | ${row.inputMean} | ${row.inputP50} | ${row.inputP95} | ${row.outputMean} | ${row.outputP95} |`,
  ),
  '',
];

const journalTables = (journal) => [
  `## Журнал состава входа: ${journal.turns} ходов, ${journal.calls} вызовов (${journal.failedCalls} отказов)`,
  '',
  '| Блок | Вызовов с блоком | Среднее, когда есть | Среднее на вызов |',
  '|---|---:|---:|---:|',
  ...journal.blocks.map(
    (r) => `| ${r.block} | ${r.callsWithBlock} | ${r.meanWhenPresent} | ${r.meanPerCall} |`,
  ),
  '',
  '| Фаза | Ходов | Вызовов на ход | Вход на ход | Выход на ход | Вход на вызов |',
  '|---|---:|---:|---:|---:|---:|',
  ...journal.byPhase.map(
    (r) =>
      `| ${r.phase} | ${r.turns} | ${r.callsPerTurn} | ${r.inputPerTurn} | ${r.outputPerTurn} | ${r.inputPerCall} |`,
  ),
  '',
  '| Роль | Вызовов | Вход, среднее | Выход, среднее |',
  '|---|---:|---:|---:|',
  ...journal.byRole.map((r) => `| ${r.role} | ${r.calls} | ${r.inputMean} | ${r.outputMean} |`),
  '',
  '| Ступень | Попыток | Принято | provider_output_invalid |',
  '|---|---:|---:|---:|',
  ...journal.byStage.map((r) => `| ${r.stage} | ${r.tried} | ${r.succeeded} | ${r.invalid} |`),
  '',
  `Доля кэша во входе: ${pct(journal.cacheShare)}. Доля рассуждения в выходе: ${pct(journal.reasoningShare)}. Реальных токенов на оценку «байты/4»: ${journal.realPerEstimated === null ? 'нет данных' : journal.realPerEstimated.toFixed(2)}.`,
  '',
];

export function renderReport({ turns, journal }) {
  if (!journal || journal.calls === 0) {
    return [
      ...turnsTable(turns),
      '## Журнал состава входа',
      '',
      'Таблицы `coach_call_metrics` нет или она пуста: журнал заработает после выкатки B-H0.',
      '',
    ].join('\n');
  }
  return [...turnsTable(turns), ...journalTables(journal)].join('\n');
}
