import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runOperation } from '../../src/runtime/operations.js';
import { digest, inspectProject } from '../../src/core/project-store.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

async function fixture() {
  const project = mkdtempSync(join(tmpdir(), 'quality-'));
  roots.push(project);
  const req = { interface_version: 1 as const, project };
  await runOperation({ ...req, operation: 'project.create', operation_id: 'init', expected: { revision: null },
    params: { topic: 'sensor', topic_slug: 'sensor', quality_gate: true } });
  mkdirSync(join(project, 'references'));
  const put = (path: string, text: string) => writeFileSync(join(project, path), text);
  const draft = 'Faster sampling with fewer bytes';
  put('MAIN.md', draft);
  const file = 'references/model.md';
  const proof = 'Batch wait plus sample processing. Include index and retained records.';
  put(file, proof);
  const base = { claim: draft, alternative: 'flat array', removal: 'no batch wait', evidence: 'derived',
    file, sha256: digest(proof), kind: 'lower', unit: 'B', parts: { records: 64, index: 16 }, reference: 100 };
  function review(checks: unknown[], blockers: string[] = []) {
    put('references/quality.json', JSON.stringify({ version: 1, draft_sha256: digest(draft), checks, blockers }));
  }
  const inspect = () => runOperation({ ...req, operation: 'quality.check' });
  let id = 0;
  function advance(target: string, all = true) {
    const paths = all ? ['MAIN.md', file, 'references/quality.json'] : ['MAIN.md'];
    const inputs = Object.fromEntries(paths.map(p => [p, digest(readFileSync(join(project, p)))]));
    return runOperation({ ...req, operation: 'workflow.advance', operation_id: 'step' + ++id,
      expected: { revision: inspectProject(project).state!.revision!, inputs },
      params: { target, artifacts: ['MAIN.md'], human_decision: true, figures_not_required: true } });
  }
  review([base]);
  return { project, put, base, review, inspect, advance };
}

it('detects retained state costs and pre-service waiting, blocks approval and reopens selection', async () => {
  const { project, base, review, inspect, advance } = await fixture();
  review([{ ...base, reference: 64 }, { ...base, kind: 'ceiling', unit: 'ms', parts: { wait: 90, service: 20 }, reference: 100 }]);
  await expect(inspect()).resolves.toMatchObject({ status: 'redesign', issues: [expect.stringContaining('80 vs 64'), expect.stringContaining('110 vs 100')] });
  for (const stage of ['RESEARCH','BRAINSTORM_R1','BRAINSTORM_R2','DRAFT','DIAGRAM_DRAFT','QA_LOOP']) await advance(stage);
  await expect(advance('FINAL_REVIEW')).rejects.toThrow(/redesign/);
  await advance('BRAINSTORM_R1');
  const state = inspectProject(project).state!;
  expect(state.current_stage).toBe('BRAINSTORM_R1');
  expect(state.stages.RESEARCH.status).toBe('completed');
  for (const key of ['BRAINSTORM_R2','DRAFT','DIAGRAM_DRAFT','QA_LOOP']) expect(state.stages[key].status).toBe('pending');
});

it('requires evidence hashes and rechecks through final completion', async () => {
  const { base, review, advance, put, inspect } = await fixture();
  review([{ ...base, kind: 'ceiling', reference: 80 }]);
  for (const stage of ['RESEARCH','BRAINSTORM_R1','BRAINSTORM_R2','DRAFT','DIAGRAM_DRAFT','QA_LOOP']) await advance(stage);
  await expect(advance('FINAL_REVIEW', false)).rejects.toThrow(/digest/);
  await advance('FINAL_REVIEW');
  await advance('DIAGRAM_FINAL');
  put(base.file, 'changed');
  await expect(advance('DONE')).rejects.toThrow(/STALE_EVIDENCE/);
  put('MAIN.md', 'edited');
  await expect(inspect()).resolves.toMatchObject({ status: 'revise', issues: expect.arrayContaining(['STALE_DRAFT']) });
  await advance('QA_LOOP');
});

it('separates missing proof from disproof and rejects invalid amounts and unsafe paths', async () => {
  const { base, review, inspect } = await fixture();
  review([{ ...base, evidence: 'pending' }], ['missing comparison']);
  await expect(inspect()).resolves.toMatchObject({ status: 'revise', issues: expect.arrayContaining(['OPEN: missing comparison']) });
  for (const bad of [{ parts: { a: -1 } }, { file: '../model.md' }, { parts: {} }, { evidence: 'guess' }]) {
    review([{ ...base, ...bad }]);
    await expect(inspect()).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  }
  review([{ ...base, kind: 'qualitative', reason: 'trace shows order preserved' }]);
  await expect(inspect()).resolves.toMatchObject({ status: 'pass' });
});
