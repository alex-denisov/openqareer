#!/usr/bin/env node
// Tests that read the source tree instead of importing it: `vitest --changed`
// never selects them, so the light run always runs them (B804).
// A new test that walks a directory goes into one of the two lists.
import { fileURLToPath } from 'node:url';

export const INVARIANT_TESTS = [
  'scripts/ci-plan.test.mjs',
  'scripts/vite/logicalVarToPhysical.test.ts',
  'server/data/candidateExportCoverage.test.ts',
  'server/routes/accountPurgeCoverage.test.ts',
  'src/features/admin/sourceCountLabel.test.ts',
  'src/features/b640/noSourceMark.test.ts',
  'src/features/shell/brandPalette.test.ts',
  'src/features/shell/copyBoundaries.test.ts',
  'src/features/shell/cssContract.test.ts',
  'src/features/shell/cssTokenContract.test.ts',
  'src/features/shell/productVocabulary.test.ts',
];

/** Walk only their own temporary or build folders. */
export const NOT_INVARIANT = [
  'scripts/build-desktop-dist.test.ts',
  'scripts/google-seo-snapshot.integration.test.mjs',
  'scripts/route-asset-budget.test.mjs',
  'scripts/seo-prepared-projection.test.ts',
  'server/observability/cpuProfileOnSignal.test.ts',
];

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(INVARIANT_TESTS.join('\n'));
