# Design: confess-resurrect (services/pipeline)

## Overview
This spec covers the two steps where a model writes something, and the deterministic guard rails around them. The model never decides whether its own output is right: citations are checked against the real source, and ports are checked against golden traces from the original VBA.

## Architecture
```
extraction.json ─► infer.ts inferContract() ─► [human confirms/edits contract] ─► confirmContract()
                                                                        │
                    golden traces (runner) ◄── trace.ts traceJob() ◄────┘
confess.ts  model ─► EARS requirements ─► requirementErrors(): citation exists? lines in the call tree?
            invalid ones are sent back with the reason and regenerated (≤3 attempts)
            ─► [human edits, adds, deletes, locks]  (requirements.ts)
resurrect.ts model ─► TypeScript port ─► port.ts loadPort() in a sandbox ─► engine checkEquivalence()
            WHILE matched < total AND round < 5: mismatches + explainMismatch() suspects ─► model ─► new port
            every round stored with match % and line diff; best round kept if never 100%
```

## Model provider
`ModelClient` is one method, `complete({ system, prompt, maxTokens }) → { text, inputTokens, outputTokens, stopReason }`.
- `VertexModel` (default): Gemini 3.1 Pro on Vertex AI, streamed, high thinking level. On Lambda it authenticates with Workload Identity Federation: the step role's AWS credentials are exchanged for a short-lived Google token, so no Google key exists anywhere.
- `BedrockModel`: Claude on Amazon Bedrock (Mantle client, adaptive thinking), selected with `SEANCE_PROVIDER=bedrock`.
- `ScriptedModel`: test double; every pipeline test runs without spending tokens.
- `budgeted()` wraps any client with a per-project token cap (R4.1).
Safety blocks map to `ModelRefusedError` for both providers, so the UI shows one message.

Live check on the order-pricing sample (scripts/live-model-check.ts, Dec 3 2026, Gemini 3.1 Pro): 11 requirements, 0 rejected, first port matched 1,000/1,000 LibreOffice traces in round 1, 7,707 tokens.

## Components and interfaces
| Module | Responsibility | Requirements |
|---|---|---|
| infer.ts | Contract proposal from params, cells read/written, validation, samples; evidence per field; refuses flagged procedures | R1.1, R1.2 |
| prompts.ts | System and step prompts; VBA semantics rules (banker's rounding, Int vs Fix, integer division) | R2.1, R3.1 |
| confess.ts, requirements.ts | Generate, validate citations, regenerate, edit/lock | R2.1–R2.3 |
| port.ts, form.ts | Load a port in a sandbox (no imports but the engine), typed form schema | R3.1 |
| resurrect.ts | Repair loop, round records, best-version fallback | R3.2–R3.4 |
| model.ts, vertex.ts, provider.ts | Providers, budget, refusal mapping | R2.1, R4.1 |

## Error handling
Invalid JSON from the model, invalid citations, ports that fail to load, and ports that throw are all treated as data for the next attempt, never as crashes. Budget exhaustion and refusals stop the step with a message the user can act on.

## Testing strategy
Scripted-model tests for every branch (regeneration, repair to 100%, five failed rounds, budget stop); property tests for requirement properties; a live check script for real provider runs.
