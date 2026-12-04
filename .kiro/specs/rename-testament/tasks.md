# Implementation Plan: rename-testament

- [x] 1. Spec written (this folder)
  - _Requirements: all_
- [x] 2. Inventory every match of the old name, including accented spellings
  - _Requirements: R1_
- [x] 3. Scripted rename with protected identifiers
  - _Requirements: R1, R2, R3, R4, R5, R7_
- [x] 4. File moves: sample manifest and hooks file
  - _Requirements: R3.3_
- [x] 5. Hand edits: infra bin comments, stack header comment, copy checks
  - _Requirements: R1.2, R7_
- [x] 6. Regenerate vendored files (build-vendor.mjs), twice
  - _Requirements: R6_
- [x] 7. pnpm install (offline first) to refresh lockfile and links
  - _Requirements: R2.2_
- [x] 8. Run pnpm -r test, pnpm -r typecheck, extractor pytest
  - _Requirements: R8.2_
- [x] 9. Final grep and list of remaining matches below
  - _Requirements: R8.1_

## Remaining matches of the old name
Each is a deployed or internal identifier the brief says to keep, plus this spec (which must name the old strings it replaces).

- infra/lib/seance-stack.ts, infra/bin/seance.ts, infra/test/stack.test.ts: file names, SeanceStack, SeanceStackProps, stack ids Seance-<stage>, role names seance-<stage>-step, tag project "seance", GUEST_SALT. These become AWS names and ids.
- infra/cdk.json: app path bin/seance.ts and gcpAudience (Google pool id "seance").
- infra/README.md, docs/architecture.md, docs/traceability.md, .kiro/specs/platform/*, apps/web/assets/js/app/config.js: references to those same stack names, role names, pool id and file names, plus the docker image tag seance-runner.
- SEANCE_PROVIDER and SEANCE_MODEL_ID (infra stack, pipeline provider.ts, lambda.ts, model.ts, tests, scripts, vendor.generated.ts, confess-resurrect design): environment variables the deployed stack sets on the Lambdas. Renaming them in code alone would break the deployed functions until the stack changes.
- seance.extraction/v1 (extractor extract.py and test, pipeline extraction.ts, test fixture): schema string written by the extractor container image, which stays.
- services/extractor and services/runner: package folders seance_extractor and seance_runner, Dockerfiles, pyproject name, runner env vars SEANCE_RUNNER_MEMORY and SEANCE_SANDBOX, LibreOffice harness names SeanceHarness and SeanceCall, temp prefixes. Container images; nothing user-facing.
- .kiro/specs/rename-testament/*: names the old strings on purpose.

## Deviation
`pnpm install --offline` succeeded but pruned about 480 lines of other-platform esbuild entries from pnpm-lock.yaml (they are not in the local store). I restored the lockfile and applied only the three `@seance` to `@testament` lines, then confirmed `pnpm install --offline --frozen-lockfile` passes.

## Results
- pnpm -r test: engine 41, infra 13, pipeline 57, contract-action 23 tests, all pass.
- pnpm -r typecheck: passes in all four packages.
- services/extractor pytest: 15 passed.
- build-vendor.mjs run twice: identical hashes for vendor.generated.ts and sandbox-engine.generated.ts.
