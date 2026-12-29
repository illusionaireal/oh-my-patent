import { readFileSync } from 'node:fs';
import { digest, json, projectFile, ProjectError, type Preconditions } from './project-store.js';

export const REVIEW = '.patent/quality/active/review.json';
type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ProjectError('INVALID_INPUT', 'Expected quality object');
  return value as Fields;
}
function label(value: unknown, key: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new ProjectError('INVALID_INPUT', 'Missing ' + key);
  return value.trim();
}
function amount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new ProjectError('INVALID_INPUT', 'Expected finite nonnegative amount');
  return value;
}

/** Recompute comparative claims from declared components. Evidence authenticity stays with reviewers. */
export function checkQuality(root: string, proposed?: Fields): {
  status: 'revise' | 'redesign' | 'pass';
  issues: string[];
  inputs: Record<string, string>;
} {
  const inputs: Record<string, string> = {};
  const issues: string[] = [];
  let redesign = false;
  function load(name: string): string {
    const bytes = readFileSync(projectFile(root, name));
    inputs[name] = digest(bytes);
    return bytes.toString('utf8');
  }
  const draft = load('MAIN.md');
  const review = proposed ?? fields(JSON.parse(load(REVIEW)));
  if (review.version !== 1) throw new ProjectError('INVALID_INPUT', 'Expected quality version 1');
  if (review.draft_sha256 !== inputs['MAIN.md']) issues.push('STALE_DRAFT');
  if (!Array.isArray(review.checks) || !review.checks.length) throw new ProjectError('INVALID_INPUT', 'Provide at least one quality check');
  if (!Array.isArray(review.blockers)) throw new ProjectError('INVALID_INPUT', 'Declare outstanding blockers');
  for (const blocker of review.blockers) issues.push('OPEN: ' + label(blocker, 'blocker'));
  for (const item of review.checks) {
    const check = fields(item);
    const claim = label(check.claim, 'claim');
    const issue = (code: string): void => { issues.push(code + ': ' + claim); };
    if (!draft.includes(claim)) issue('CLAIM_NOT_FOUND');
    label(check.alternative, 'simpler alternative');
    label(check.removal, 'effect of removal');
    if (check.evidence === 'pending') { issue('MISSING_EVIDENCE'); continue; }
    if (!['measured', 'derived'].includes(String(check.evidence)) || typeof check.evidence !== 'string') {
      throw new ProjectError('INVALID_INPUT', 'Evidence must be measured, derived or pending');
    }
    const file = label(check.file, 'evidence file');
    if (!/^references\/[\w-]+\.(md|txt|csv|json)$/.test(file)) {
      throw new ProjectError('INVALID_INPUT', 'Use a separate local evidence file in references/');
    }
    if (!load(file).trim() || check.sha256 !== inputs[file]) issue('STALE_EVIDENCE');
    if (check.kind === 'qualitative') {
      label(check.reason, 'qualitative justification');
      continue;
    }
    if (check.kind !== 'lower' && check.kind !== 'higher' && check.kind !== 'ceiling') {
      throw new ProjectError('INVALID_INPUT', 'Expected lower, higher, ceiling or qualitative');
    }
    label(check.unit, 'unit');
    const parts = fields(check.parts);
    if (!Object.keys(parts).length) throw new ProjectError('INVALID_INPUT', 'Missing additive components');
    const total = amount(Object.values(parts).map(amount).reduce((a, b) => a + b, 0));
    const reference = amount(check.reference);
    if (check.kind === 'lower' ? total >= reference : check.kind === 'higher' ? total <= reference : total > reference) {
      issue('FAILED_' + check.kind.toUpperCase() + ' (' + total + ' vs ' + reference + ')');
      redesign = true;
    }
  }
  const stale = issues.some(i => /^(STALE_|CLAIM_NOT_FOUND)/.test(i));
  return { status: redesign && !stale ? 'redesign' : issues.length ? 'revise' : 'pass', issues, inputs };
}

/** Bind the agent's review to the exact draft and evidence read during QA. */
export function recordQuality(root: string, params: Fields, expected: Preconditions) {
  const inputs = expected.inputs ?? {};
  if (!Array.isArray(params.checks)) throw new ProjectError('INVALID_INPUT', 'Provide checks');
  const checks = params.checks.map(item => {
    const check = fields(item);
    if (check.evidence === 'pending') return check;
    const file = label(check.file, 'evidence file');
    return { ...check, sha256: inputs[file] };
  });
  const review = { version: 1, draft_sha256: inputs['MAIN.md'], checks, blockers: params.blockers };
  const result = checkQuality(root, review);
  for (const [name, hash] of Object.entries(result.inputs)) {
    if (inputs[name] !== hash) throw new ProjectError('INVALID_INPUT', 'Missing reviewed input digest: ' + name);
  }
  const content = json(review);
  result.inputs[REVIEW] = digest(content);
  return { content, result };
}
