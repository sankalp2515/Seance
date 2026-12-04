# Traceability: spec requirement → proving test

Status ✓ means the test was run and passed on Dec 3 2026: engine 41/41, extractor 15/15, runner 6/6 in the container (network off), pipeline 41/41, contract-action 7/7, infra 9/9. Live model check (Gemini 3.1 Pro on Vertex AI, scripts/live-model-check.ts): 11 requirements, 0 rejected, port matched 1,000/1,000 in round 1. "✓ synth" means the CloudFormation template was generated and asserted, but the stack has not been deployed yet.

## engine-core (packages/engine)
| Req | Test | Status |
|---|---|---|
| R1.1 contract model | test/contract.test.ts › R1.1 accepts the sample contract | ✓ |
| R1.2 schema rejects unknown types naming the field | test/contract.test.ts › R1.2 (2 tests) | ✓ |
| R1.3 lossless round-trip (property, 300 runs) | test/contract.test.ts › R1.3 | ✓ |
| R2.1 deterministic generation per seed, in domain | test/generate.test.ts › R2.1 (2 tests) | ✓ |
| R2.2 boundaries incl. ±1 around stated thresholds | test/generate.test.ts › R2.2 | ✓ |
| R2.3 empty/invalid range fails naming the input | test/generate.test.ts › R2.3 | ✓ |
| R3.1 matched/total over golden traces | test/oracle.test.ts › R3.1 (1,000 LibreOffice traces, faithful port 1,000/1,000) | ✓ |
| R3.2 per-output tolerance, exact at declared decimals | test/oracle.test.ts › R3.2 | ✓ |
| R3.3 mismatch has input, old, new, abs diff | test/oracle.test.ts › R3.1/R3.3, R3.3 | ✓ |
| R3.4 1,000 traces < 1 s in Node | test/oracle.test.ts › R3.4 (~2 ms) | ✓ |
| R3.4 … and in the browser | — | GAP (engine has no Node imports; add a browser run with the web app) |
| R4.1 rank likely-violated requirements | test/explain.test.ts › R4.1 (3 tests: rounding → REQ-6, threshold → REQ-3, property → REQ-2) | ✓ |
| R4.2 a requirement or explicit "unexplained" | test/explain.test.ts › R4.2 (2 tests) | ✓ |
| R5.1 vbaRound, Int, Fix, Mod, \, coercion helpers | test/vba.test.ts › R5.1 (11 property/example tests) | ✓ |
| R5.2 helpers match recorded LibreOffice outputs | test/vba.test.ts › R5.2 (8 helpers, 3,175 recorded calls) | ✓ |
| R6.1 report fields, mismatches capped at 50 | test/report.test.ts › R6.1 (2 tests) | ✓ |
| R6.2 never "equivalent" with N < 100 or a mismatch (property) | test/report.test.ts › R6.2 | ✓ |

## ingest (services/extractor) — `python -m pytest` in services/extractor
| Req | Test | Status |
|---|---|---|
| R1.1 .xlsm/.xls/.bas up to 20 MB | test_extractor.py › test_upload_accepts_allowed_types_and_checks_magic_bytes; platform.test.ts › validates uploads and presigns for 5 minutes, 20 MB | ✓ |
| R1.1 presigned URL expiring in 5 min, signed-in user | platform.test.ts › R3 validates uploads (memory presigner) | ✓ logic / S3 adapter not built |
| R1.2 wrong type, too large, no VBA: says which + how to export | test_upload_rejections_name_the_problem; test_xlsm_without_vba_says_so | ✓ |
| R1.3 .xlsb rejected with guidance | test_upload_rejections_name_the_problem[xlsb] | ✓ |
| R2.1 every module: name, type, source, lines (oletools) | test_pricing_module_and_procedures (.bas) | ✓ for .bas; GAP: no real Excel-authored .xlsm with VBA tested (no Excel here) |
| R2.2 sheets, used ranges, names, validation, ≤50 sample rows | test_workbook_structure_names_validation_and_sample_cap | ✓ (.xls structure reported as unavailable) |
| R2.3 procedures with typed params and spans | test_params_continuations_suffixes_optional_defaults; test_property_random_modules_never_crash_and_spans_nest (200 random modules) | ✓ |
| R3.1 portable vs flagged with reasons (UserForm, events, file I/O, network/COM, Declare, Shell/SendKeys, ActiveX) | test_coverage_flags_each_category_with_reasons; test_flagged_propagates_transitively | ✓ |
| R3.2 coverage before porting; flagged excluded from contracts | pipeline.test.ts › refuses flagged procedures; platform.test.ts › extract step reports coverage before the confirm gate | ✓ |

## oracle-runner (services/runner) — `services/runner/test.ps1` (LibreOffice Python)
| Req | Test | Status |
|---|---|---|
| R1.1 inject source, call per input, outputs in order | test_function_batch_matches_recorded_golden_traces (1,000/1,000 equal to the engine fixtures) | ✓ |
| R1.2 Sub-style: write input cells, run, read output cells | test_sub_style_reads_and_writes_mapped_cells | ✓ |
| R1.3 a VBA error is recorded for that input and the batch continues | test_errors_are_recorded_per_input_and_batch_continues (needed the error harness: headless LibreOffice otherwise returns 0 for 1/0) | ✓ |
| R2.1 no network, /tmp only, 60 s, 2 GB | Dockerfile run flags (--network none --read-only --memory 2g); RLIMIT_AS on Linux | GAP until the image is built (Docker not running) |
| R2.2/R2.3 infinite loop killed at the cap, names the input | test_infinite_loop_is_killed_at_the_cap | ✓ |
| R2.3 URL call fails without network | test_network_call_fails_inside_sandbox (in `docker run --network none --read-only --memory 2g`) | ✓ |
| R3.1 Lambda container image + identical local run | `docker build -t seance-runner services/runner` (753 MB); all runner tests pass inside it | ✓ local; not yet on Lambda |
| R3.2 cold start measured, warm-up ping | local container: LibreOffice start 3.9–4.1 s cold, 0 ms warm (hack/08-build.md); prod pings every 5 min | ✓ local; Lambda figure after deploy |

## confess-resurrect (services/pipeline) — `pnpm --filter @testament/pipeline test`
| Req | Test | Status |
|---|---|---|
| R1.1 propose contract from params, code, validation, samples | pipeline.test.ts › proposes typed inputs…; maps a Sub's cell reads and writes | ✓ |
| R1.2 nothing runs on an unconfirmed contract | platform.test.ts › whole pipeline (trace starts only after confirmContract passes the gate) | ✓ |
| R2.1 EARS requirements with real citations (configured model) | pipeline.test.ts › regenerates invalid requirements… (scripted model); vertex.test.ts (6 tests: streaming, thinking tokens, truncation, refusals, provider switch); live run on Gemini 3.1 Pro: 11 requirements, all citations valid | ✓ |
| R2.2 reject and regenerate invalid citations | same test + accepts the sample requirements and rejects bad citations | ✓ |
| R2.3 edit, add, delete, lock | pipeline.test.ts › lets users edit, delete and lock | ✓ |
| R3.1 TS module with engine helpers + typed form schema | loads a port in a sandbox…; form schema follows the contract | ✓ |
| R3.2 repair loop < 5 rounds with mismatches + requirement | repairs from mismatches until the port matches…; live run matched 1,000/1,000 in round 1 | ✓ |
| R3.3 each round recorded (match %, diff) | same test (rounds, diff) + platform rounds.json | ✓ |
| R3.4 best version shown with its mismatches | stops at 5 rounds and returns the best version… | ✓ |
| R4.1 token cap per project, clear stop | R4 cost control; platform › stops at the project's token budget | ✓ |

## platform — `pnpm --filter @testament/pipeline test` (api.test, platform.test) and `pnpm --filter @testament/infra test` (stack.test)
| Req | Test | Status |
|---|---|---|
| R1.1 Cognito sign-in for project routes | api.test › health is public; everything else needs a token; stack.test › Cognito email sign-in. Production verifier: aws-jwt-verify (access tokens) | ✓ (live Cognito untested until deploy) |
| R1.2 user B cannot read user A's project | platform.test › user B cannot read…; api.test › bob cannot see, start, read or delete it | ✓ |
| R1.3 delete project and all artefacts | platform.test › deleting a project removes its files…; DELETE /projects/{id} | ✓ |
| R2.1 SQS intake, Step Functions extract → … → prove | platform.test whole pipeline (in memory); stack.test › every step in order with two waitForTaskToken gates, SQS + DLQ; live: scripts/e2e-live.ts on Seance-dev (ap-southeast-2), equivalent on 1,000 inputs | ✓ deployed |
| R2.2 step status persisted, streamable | platform.test (steps + events with cursor); api.test › `?since=` returns only newer events | ✓ |
| R3.1 10 uploads/hour, 20 runs/day | platform.test limits; S3 presigned POST enforces 20 MB and the exact key | ✓ |
| R3.2 uploads deleted within 24 h; traces synthetic only | stack.test › uploads expire after 1 day | ✓ synth |
| R4.1 CDK, one deploy per stage | stack.test › prod retains data, dev cleans up; vertex default: fixed step role, keyless WIF config, no Bedrock rights; bedrock switch | ✓ synth (offline); first deploy waits on IAM permissions for the deploying user |

## living-contract — `pnpm --filter @testament/contract-action test`
| Req | Test | Status |
|---|---|---|
| R1.1 export: module, form schema, traces, contract, spec, property tests, workflow, README, LICENSE | export.test.ts › contains the port, spec, traces…; carries its own engine and checker…; manual: exported repo in a clean folder, `npm install && npm test && npm run contract` green, removing the cap fails naming REQ-4 | ✓ (form *app* waits for the frontend; form schema included) |
| R1.2 zip download and push to a new GitHub repo | zips into an archive…; pushes to a new GitHub repository with one commit | ✓ (mocked GitHub) |
| R2.1 on PR, run golden traces + properties | contract.test.ts › passes for the faithful port | ✓ |
| R2.2 fail and comment with requirement, input, old vs new | removes the 15% cap…; GitHub integration (sticky comment) | ✓ |
| R2.3 acceptance: removing the 15% cap fails naming the cap requirement | contract.test.ts › acceptance (names REQ-4) | ✓ |
| R3.1 Kiro hook re-runs the contract on save | export includes .kiro/hooks/testament-contract.json; repo hook command ran green | ✓ command; format matches kiro.dev/docs/hooks (version v1, PostFileSave, matcher, command action) |
