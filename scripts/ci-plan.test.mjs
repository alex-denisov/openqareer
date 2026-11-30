import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lightRunCovers, needsB640Specs } from './ci-plan-lib.mjs';
import { INVARIANT_TESTS, NOT_INVARIANT } from './invariant-tests.mjs';

const check = (name, status, conclusion = null, run = 1) => ({
  name,
  status,
  conclusion,
  details_url: `https://github.com/o/r/actions/runs/${run}/job/9`,
});

describe('lightRunCovers: a merge-ready label does not repeat the light run (B804)', () => {
  it('covers a head with a green Verify', () => {
    expect(lightRunCovers([check('Verify', 'completed', 'success')], 2)).toBe(true);
  });
  it.each(['Plan gates', 'Affected tests (shard 1/1)', 'Lint, types, audit, built shell'])(
    'covers a head whose other run is still going (%s)',
    (name) => {
      expect(lightRunCovers([check(name, 'in_progress')], 2)).toBe(true);
    },
  );
  it('does not count its own run', () => {
    expect(lightRunCovers([check('Plan gates', 'in_progress', null, 2)], 2)).toBe(false);
  });
  it.each(['failure', 'cancelled', 'skipped'])('runs again after a %s Verify', (conclusion) => {
    expect(lightRunCovers([check('Verify', 'completed', conclusion)], 2)).toBe(false);
  });
  it('runs again when a gate failed and a sibling job is still going', () => {
    const checks = [
      check('Affected tests (shard 1/1)', 'completed', 'failure'),
      check('Lint, types, audit, built shell', 'in_progress'),
    ];
    expect(lightRunCovers(checks, 2)).toBe(false);
  });
  it('judges the newest Verify, not an older green one', () => {
    const checks = [
      check('Verify', 'completed', 'success', 1),
      check('Verify', 'completed', 'failure', 3),
    ];
    expect(lightRunCovers(checks, 9)).toBe(false);
    expect(lightRunCovers([...checks, check('Verify', 'completed', 'skipped', 4)], 9)).toBe(false);
  });
  it('ignores foreign checks and an empty head', () => {
    expect(lightRunCovers([check('Merge batch', 'in_progress')], 2)).toBe(false);
    expect(lightRunCovers([], 2)).toBe(false);
  });
});

describe('needsB640Specs', () => {
  it.each(['src/features/b640/profile/CityRow.tsx', 'e2e/b640/offersFixture.ts'])(
    'runs the cabinet specs for %s',
    (file) => expect(needsB640Specs(['README.md', file])).toBe(true),
  );
  it('skips them for other files', () => {
    expect(needsB640Specs(['server/app.ts', 'src/features/b640/x.test.ts'])).toBe(false);
  });
});

describe('invariant tests', () => {
  it('lists only files that exist', () => {
    expect(INVARIANT_TESTS.filter((file) => !existsSync(file))).toEqual([]);
  });
  it('classifies every test that walks a directory', () => {
    const walkers = ['src', 'server', 'shared', 'scripts']
      .flatMap((root) =>
        readdirSync(root, { recursive: true, encoding: 'utf8' }).map((f) => `${root}/${f}`),
      )
      .filter((file) => /\.test\.(ts|tsx|mjs)$/.test(file))
      .filter((file) =>
        /readdir(Sync)?\(|globSync\(|import\.meta\.glob/.test(readFileSync(file, 'utf8')),
      );
    const known = new Set([...INVARIANT_TESTS, ...NOT_INVARIANT]);
    expect(walkers.filter((file) => !known.has(file))).toEqual([]);
  });
});
