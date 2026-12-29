// Run after npm run build. Synthetic detection cases, no network or model calls.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QualityChecker } from '../dist/skills/quality-gate.js';
import { digest } from '../dist/core/project-store.js';
import { runOperation } from '../dist/runtime/operations.js';

const project = mkdtempSync(join(tmpdir(), 'omp-bench-'));
const req = { interface_version: 1, project };
const put = (name, value) => writeFileSync(join(project, name), value);
try {
  await runOperation({ ...req, operation: 'project.create', operation_id: 'create',
    expected: { revision: null }, params: { topic: 'Sensor', topic_slug: 'sensor', quality_gate: true } });
  mkdirSync(join(project, 'references'));
  const claim = '采样耗时不超过100毫秒，存储小于100字节';
  const draft = ['# 发明名称','## 技术领域','## 背景技术','## 发明内容',claim,
    '## 具体实施方式','## 权利要求书','1. 采样','2. 存储','3. 输出','## 摘要','## 附图说明'].join('\n');
  put('MAIN.md', draft);
  const rows = [];
  let revision = 0;
  for (const [scenario, wait, retained, expected] of [
    ['within bounds', 30, 50, 'pass'], ['inclusive deadline', 80, 70, 'pass'],
    ['queue delay', 90, 50, 'redesign'], ['retained data', 20, 90, 'redesign'],
    ['no strict improvement', 10, 80, 'redesign'], ['both exceeded', 100, 100, 'redesign'],
    ['missing evidence', 0, 0, 'revise'], ['changed evidence', 30, 50, 'revise']
  ]) {
    const proof = JSON.stringify({ wait, retained, service: 20, index: 20 });
    const file = 'references/components.json';
    put(file, proof);
    const base = { claim, alternative: 'direct sampling', removal: 'no queue or index',
      evidence: scenario === 'missing evidence' ? 'pending' : 'derived', file, reference: 100 };
    await runOperation({ ...req, operation: 'quality.record', operation_id: 'case-' + revision,
      expected: { revision: revision++, inputs: { 'MAIN.md': digest(draft), [file]: digest(proof) } },
      params: { blockers: [],
      checks: [{ ...base, kind: 'ceiling', unit: 'ms', parts: { wait, service: 20 } },
        { ...base, kind: 'lower', unit: 'bytes', parts: { retained, index: 20 } }] } });
    if (scenario === 'changed evidence') put(file, '{}');
    const result = await runOperation({ ...req, operation: 'quality.check' });
    assert.equal(result.status, expected, scenario);
    rows.push({ scenario, structureScore: new QualityChecker().getScore(draft), status: result.status, expected });
  }
  console.table(rows);
} finally {
  rmSync(project, { recursive: true, force: true });
}
