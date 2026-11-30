// Pure decisions of the "Plan gates" job (verify-and-deploy.yml). B804.

const VERIFY = 'Verify';
const GATES = ['Plan gates', 'Affected tests', 'Cabinet specs', 'Lint, types, audit, built shell'];
const isGate = (check) => GATES.some((name) => check.name.startsWith(name));
const runId = (check) => /\/actions\/runs\/(\d+)/.exec(check.details_url ?? '')?.[1] ?? '';

/**
 * Whether another run on the same head already gives (or is about to give) the
 * light verdict, so a merge-ready label need not repeat it. A failed or
 * cancelled run does not cover: re-labelling stays the way to try again.
 * `checks` are the head's check runs as the REST API returns them.
 */
export function lightRunCovers(checks, ownRunId) {
  const others = checks.filter((check) => runId(check) !== String(ownRunId));
  // The newest verdict counts, as in the batcher; a skipped Verify is a label no-op.
  const verdict = others
    .filter((c) => c.name === VERIFY && c.conclusion && c.conclusion !== 'skipped')
    .sort((a, b) => Number(runId(b)) - Number(runId(a)))[0];
  if (verdict?.conclusion === 'success') return true;
  const failed = new Set(others.filter((c) => c.conclusion === 'failure').map(runId));
  return others.some((c) => isGate(c) && c.status !== 'completed' && !failed.has(runId(c)));
}

const CABINET = /^(src\/features\/b640|e2e\/b640)\//;
const UNIT_TEST = /\.test\.tsx?$/;

/**
 * Cabinet changes break cabinet specs that the import graph of --only-changed
 * never reaches (specs drive the built app), so they run as a whole.
 */
export function needsB640Specs(files) {
  return files.some((file) => CABINET.test(file) && !UNIT_TEST.test(file));
}
