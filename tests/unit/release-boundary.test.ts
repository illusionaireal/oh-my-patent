import { expect, it } from 'vitest';
import { assertReleaseFiles } from '../../scripts/release-boundary.mjs';

it('rejects developer tools and test data even inside packaged runtime folders', () => {
  for (const path of ['scripts/benchmark-quality.mjs', 'dist/check.test.js', 'src/__fixtures__/case.json',
    'skills/oh-my-patent/evals/data.csv', 'dist/debug-trace.js', 'tests\\example.js', 'dist/query.spec.ts.map']) {
    expect(() => assertReleaseFiles([path])).toThrow(/Development-only/);
  }
  expect(() => assertReleaseFiles(['scripts/runtime.mjs', 'src/skills/quality-gate/SKILL.md',
    'dist/core/quality.js', 'src/agents/patentability-evaluator.md'])).not.toThrow();
});
