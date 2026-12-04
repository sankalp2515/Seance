# Design: rename-testament

## Approach
One scripted pass (a throwaway Node script, not committed) over tracked text files, with a protect-then-restore step for identifiers that must stay. Then manual edits for the cases a script cannot judge, git mv for file renames, vendor regeneration, pnpm install, and the test suite.

## Replacement rules (order matters)
1. Metaphor copy first: "Run the séance" -> "Run the proof"; "Your séances" -> "Your projects".
2. Protect kept identifiers behind placeholders: stack names Seance-dev/Seance-prod/Seance-${stage}, SeanceStack(+Props), seance-stack, bin/seance.ts, role names seance-<stage>-step, tag project "seance", Google pool id `seance` (workloadIdentityPools/seance, --workload-identity-pool=seance, pools create seance), env vars SEANCE_PROVIDER and SEANCE_MODEL_ID (set by the deployed stack), seance.extraction/v1 (schema string written by the deployed extractor container), seance_extractor / seance_runner and their image names.
3. Replace by case: Séance->Testament, SÉANCE->TESTAMENT, séance->testament, Seance->Testament, SEANCE->TESTAMENT, seance->testament (covers @seance/, seance.json, seance/, seance-*).
4. Restore placeholders.

## Scope of the pass
Excluded from the pass: infra/lib/seance-stack.ts, infra/bin/seance.ts, infra/cdk.json, services/extractor, services/runner, pnpm-lock.yaml (regenerated), *.generated.ts (regenerated), the rename-testament spec itself. User-facing strings in infra bin comments are edited by hand.

## File moves
samples/order-pricing/seance.json -> testament.json; .kiro/hooks/seance-hooks.json -> testament-hooks.json (git mv, no commit).

## Verification
git grep for the old name (both spellings, composed and decomposed accent), vendor build twice with no diff, pnpm -r test, pnpm -r typecheck, extractor pytest.
