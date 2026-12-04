# Architecture

One CDK stack per stage ([infra/lib/seance-stack.ts](../infra/lib/seance-stack.ts)). Everything is serverless and costs nothing while idle.

## Principles
1. **The original decides.** Equivalence comes from replaying recorded runs of the original macro, never from a model's opinion.
2. **The model drafts, people approve.** Two human gates (confirm the contract, lock the rules) are Step Functions task tokens, so a run can wait days without holding compute.
3. **Untrusted code never touches the host.** Model-written ports and properties run in an isolated realm; the original macro runs in a container with no network.
4. **Small blast radius.** Each function gets only the permissions it needs; only the Step function calls the model; only the Api function creates guest users, in this pool only.

## Components
| Component | Runtime | Responsibility |
|---|---|---|
| Web app | CloudFront + private S3 (OAC) | Landing page and app; strict CSP (scripts from self only), HSTS, no framing; runtime config written at deploy |
| Api | Lambda (Node 22) | Routes in [api.ts](../services/pipeline/src/platform/api.ts); user id only from the verified Cognito token; guest sessions |
| Starter | Lambda, SQS-triggered | One Step Functions execution per run request; idempotent (execution name = project + message id) |
| Step | Lambda, 15 min | Every TypeScript pipeline step ([steps.ts](../services/pipeline/src/platform/steps.ts)); the only role allowed to call the model |
| Extractor | Lambda container (Python) | oletools + openpyxl: modules, procedures, workbook structure, coverage flags |
| Runner | Lambda container (LibreOffice) | Runs the original VBA on 1,000 inputs; isolated VPC, no NAT or internet gateway, S3 via gateway endpoint |
| Pipeline | Step Functions | Extract → Propose → AwaitConfirm → PrepareTrace → Trace → Confess → AwaitLock → Resurrect → Prove; any failure marks the running step failed |
| Model | Vertex AI (Gemini) via Workload Identity Federation; Bedrock (Claude) behind the same interface | Requirements, ports, properties. No Google key exists: the Step role's AWS credentials are exchanged for a short-lived token; Google trusts only `seance-<stage>-step` |

## Data
**DynamoDB, one table** (`pk`, `sk`, `ttl`):
| Item | pk | sk |
|---|---|---|
| Project | `USER#<sub>` | `PROJECT#<id>` |
| Step status | `USER#<sub>` | `PROJECT#<id>#STEP#<step>` |
| Event (stream cursor) | `USER#<sub>` | `PROJECT#<id>#EVENT#<time>#<rand>` |
| Rate counters | `USER#<sub>`, `GLOBAL`, `GUEST` | `RATE#<kind>#<window>`, `DAY#<day>`, `IP#<hmac>#<day>` (TTL) |

Every read is a key or begins-with query under the caller's own partition, so isolation is structural. **S3:** `uploads/<sub>/<id>/` (lifecycle: deleted after 24 h) and `projects/<sub>/<id>/` (extraction, contract, traces, requirements, rounds, port, proof, export).

## API
`GET /health` · `POST /guest` (public, rate limited) · `GET|POST /projects` · `GET|DELETE /projects/{id}` (`?since=` cursor) · `POST …/start` · `GET …/artifacts/{name}` · `POST …/contract` (gate 1) · `PATCH …/requirements` · `POST …/lock` (gate 2) · `GET …/export.zip` · `POST …/github` (token used once, never stored or logged).
Errors are `{error}` with 400/401/404/409/429; anything unexpected is a generic 500 and logged without user data.

## Security
| Threat | Control |
|---|---|
| Prompt injection in a workbook makes the model write escaping code | [sandbox.ts](../services/pipeline/src/sandbox.ts): no host object enters the realm, engine evaluated inside it, JSON-only boundary, string code generation off, timeouts on load, export lookup and every call. 11 attack tests. |
| Malicious VBA | Runs only in LibreOffice in an isolated VPC with no internet, read-only root, 2 GB, 120 s |
| Cross-tenant access | User id from the verified token only; keys scoped to the caller's partition; tests prove user B gets 404 |
| Cost abuse via guests | Guests per IP-HMAC (5/day) and per day (300); runs per user (20/day) and globally (200/day); per-project token budget; API throttling 20 rps / burst 50 |
| Upload abuse | Presigned POST: exact key, 20 MB cap, SSE, 5-minute expiry; type and magic-byte checks |
| XSS | All dynamic HTML escaped; CSP blocks inline and third-party scripts |
| Secrets | None in the repo or the stack; Google access is keyless; GitHub tokens are used once |

## Failure modes
| Failure | Effect | Recovery |
|---|---|---|
| Start message fails | Retried 3 times by SQS, then dead-lettered | Alarm `StartsDeadLettered`; resend from the DLQ |
| A step throws | Execution goes to MarkFailed; the step shows the reason | Alarm `RunsFailed`; the user can start again |
| Model refuses, truncates or returns invalid output | Treated as data: regenerate (citations) or repair round (ports), up to limits | Best version shown with its mismatches |
| Runner cold start (~35 s) | Slower first run | Warm ping every 5 minutes in prod |
| SQS redelivery | Duplicate start | Execution name is deterministic; `ExecutionAlreadyExists` is ignored |
| Gate never answered | Execution waits | Task token times out after 7 days |

## Scaling path
The stateless parts scale with Lambda and Step Functions as they are. The next limits, in order: model throughput (add a gateway with provider fallback and caching by code hash), runner concurrency (move LibreOffice to a warm pool on Fargate fed by the queue), and untrusted-code isolation at volume (a Firecracker microVM per replay). Data residency comes from per-region stacks; organisations, SSO and audit logs sit on the same single-table model with an org partition.
