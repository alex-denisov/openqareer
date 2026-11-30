#!/usr/bin/env node
// CLI over ci-plan-lib.mjs; reads stdin, prints true or false.
//   gh api .../check-runs --jq '.check_runs[]' | node scripts/ci-plan.mjs covered <run id>
//   gh api .../pulls/N/files --jq '.[].filename' | node scripts/ci-plan.mjs b640
import { readFileSync } from 'node:fs';
import { lightRunCovers, needsB640Specs } from './ci-plan-lib.mjs';

const [command, runId] = process.argv.slice(2);
const lines = readFileSync(0, 'utf8').split('\n').filter(Boolean);

if (command === 'covered' && runId) {
  console.log(
    lightRunCovers(
      lines.map((line) => JSON.parse(line)),
      runId,
    ),
  );
} else if (command === 'b640') {
  console.log(needsB640Specs(lines));
} else {
  console.error('usage: ci-plan.mjs covered <run id> | b640');
  process.exit(2);
}
