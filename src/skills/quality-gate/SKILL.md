---
name: quality-gate
description: Use when validating patent disclosure completeness, evidence quality, citation integrity, and workflow exit criteria.
---

# Quality Gate Skill

Validates patent disclosure completeness and quality.

## Usage

Import from `../skills/quality-gate.ts`:

```typescript
import { QualityChecker } from '../skills/quality-gate';

const checker = new QualityChecker();
const issues = checker.check(content);
const score = checker.getScore(content);
```

## Checks

### Required (ERROR)
- Title (发明名称)
- Technical Field (技术领域)
- Background (背景技术)
- Summary (发明内容)
- Embodiments (具体实施方式)
- Claims (权利要求书)

### Recommended (WARNING)
- Abstract (摘要)
- Drawings Description (附图说明)

### Informational (INFO)
- Claim count recommendation

## Score Calculation

- ERROR: -20 points
- WARNING: -5 points
- INFO: -2 points
- Base: 100 points

## Technical review (runtime interface 1)

The heading score above cannot establish technical validity. For new full projects
pass `quality_gate: true` in project.create params. At QA the agent calls the quality.record mutation using the normal operation ID,
expected revision and expected.inputs for MAIN.md and every evidence file read.
Never ask users to maintain hashes, JSON or test scripts. The runtime stores the
review under .patent and returns data.result. Example params:

```json
{
  "blockers": [],
  "checks": [{
    "claim": "total response within 100 ms",
    "alternative": "process each sample immediately",
    "removal": "removing batching removes wait but adds per-sample work",
    "evidence": "derived",
    "file": "references/timing.md",
    "kind": "ceiling",
    "unit": "ms",
    "parts": {"queue": 90, "service": 20},
    "reference": 100
  }]
}
```

Use exact current draft excerpts, one per material benefit. List unresolved blocking
issues as strings in blockers. The example deliberately fails (110 > 100).
For each check compare a simpler alternative and removal of the mechanism.
Use measured for actual observations with raw results and reproduction steps,
derived for a documented calculation with explicit assumptions. Use pending if
evidence is unavailable (omit file and metric fields, expect revise).
Use a separate nonempty references/<slug>.md, .txt, .csv or .json file per
evidence source. Use ASCII letters, digits, underscores and hyphens in slugs.
Record lowercase SHA-256 hex digests. All parts must be nonnegative additive
components in the same unit and scenario. lower/higher require strict improvement
over reference. ceiling allows equality. Use integer scaled units for precision.
For a nonnumeric claim only, use qualitative with a reason instead of numeric fields.
Reviewers must check completeness, baseline fairness, arithmetic assumptions,
source authenticity and consistency with the draft. The runtime cannot infer omitted
costs, verify prose, establish patentability or authenticate measurements.

Call the installed JSON runtime with
`{"interface_version":1,"operation":"quality.check","project":"<project>"}`.
Read data.status even when ok=true. revise requires evidence or drafting fixes.
redesign requires reconsidering the route via BRAINSTORM_R1 from QA_LOOP or
FINAL_REVIEW. From DIAGRAM_FINAL first reopen QA_LOOP. Retain prior files for
audit, select again and refresh affected reviews. After each edit review the changed material and call quality.record again.
A return to BRAINSTORM_R1 clears the active review.
Only pass permits advancement to FINAL_REVIEW, DIAGRAM_FINAL or DONE on gated
projects. Merge data.inputs into expected.inputs alongside other artifact hashes.
Use the normal human approval and figure checks. Never edit state to bypass a gate.
