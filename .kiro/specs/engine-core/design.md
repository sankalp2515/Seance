# Design: engine-core (packages/engine)

## Overview
The engine is the part of Testament that decides whether a port is right. It is pure TypeScript with no AWS, network or file imports, so the same code runs in Lambda, in the GitHub Action, in a Kiro hook and in the browser. Everything that can be a property test is one.

## Architecture
```
contract.ts ──► generate.ts ──► (runner records golden traces) ──► oracle.ts ──► explain.ts ──► report.ts
   zod schema     fast-check        inputs + original outputs         compare        rank REQs      verdict
                  + boundaries                                                       per mismatch
vba.ts: VBA-faithful helpers used by every generated port (vbaRound, vbaInt, vbaFix, vbaMod, vbaIntDiv, coercion)
```

## Components and interfaces
| Module | Responsibility | Key exports | Requirements |
|---|---|---|---|
| contract.ts | One typed model of a macro's I/O contract; schema validation names the bad field | `ContractSchema`, `parseContract`, `serializeContract`, `ContractError` | R1.1–R1.3 |
| generate.ts | Deterministic inputs per seed; boundaries and ±1 around thresholds stated in requirements; fails early on empty domains | `generateInputs`, `boundaryValues`, `thresholdsFor`, `validateDomain`, `InputDomainError` | R2.1–R2.3 |
| oracle.ts | Runs a candidate over golden traces; per-output tolerance from declared decimals | `checkEquivalence`, `valuesMatch`, `toleranceOf`, `GoldenTrace`, `Mismatch` | R3.1–R3.4 |
| explain.ts | Ranks the requirements a mismatch most likely breaks, from citations, threshold proximity and per-requirement properties; says "unexplained" otherwise | `explainMismatch`, `RequirementProperty` | R4.1–R4.2 |
| vba.ts | VBA numeric semantics: banker's rounding on decimals, Int vs Fix, Mod sign, integer division, Variant coercion and overflow ranges | `vbaRound`, `vbaInt`, `vbaFix`, `vbaMod`, `vbaIntDiv`, `vbaCLng`, `vbaCInt`, `vbaCDbl`, `vbaCBool`, `vbaCStr`, `vbaCCur`, date serials | R5.1–R5.2 |
| report.ts | Proof report and verdict; never "equivalent" under 100 traces or with any mismatch | `buildReport`, `verdictOf`, `MIN_TRACES_FOR_EQUIVALENCE` | R6.1–R6.2 |

## Data models
- `Contract`: `{ id, entry: { module, procedure, kind }, inputs: InputSpec[], outputs: OutputSpec[], requirements: Requirement[] }`
- `InputSpec`: discriminated union on `type` (number with min/max/decimals, integer, enum, string with pattern, boolean, date with range).
- `Requirement`: `{ id: "REQ-n", text: EARS, citation: "Module:start-end" }`
- `GoldenTrace`: `{ inputs: Value[], outputs: Value[] | { error } }`, recorded by the LibreOffice runner from the original VBA.

## Error handling
Schema errors and empty domains throw typed errors (`ContractError`, `InputDomainError`) whose message names the field, so the UI can point at it. VBA runtime errors are values in traces (the original raised, so the port must raise too), never exceptions in the oracle.

## Testing strategy
- Property tests (fast-check) for round-trip, determinism, domain membership, verdict safety and every VBA helper.
- Differential tests: helpers against 3,175 calls recorded in LibreOffice (`scripts/record_lo_fixtures.py`).
- Mutation fixtures (`test/fixtures/mutant-ports.ts`): known-wrong ports (Math.round instead of banker's rounding, missing cap) must fail and be traced to the right requirement.
- Performance: 1,000 traces checked in ~2 ms in Node.
