# Design: platform (infra, auth, jobs)

## Overview
One CDK stack per stage runs the whole product on AWS serverless pieces that cost nothing while idle. The design keeps two human gates (confirm the contract, lock the requirements) inside a Step Functions run, so a run can wait days for a person without holding compute.

## Architecture
```
Web app ── Cognito (email) ──► HTTP API (CORS = web origin, 20 req/s, burst 50) ──► Api Lambda (api.ts)
   │                                                         │ project CRUD, artefacts, export, gates, GitHub push
   └── presigned POST ──► S3 uploads/ (deleted after 24 h)   │
                                                             ▼
                                       SQS StartQueue (+DLQ) ──► Starter Lambda ──► Step Functions
Step Functions: MarkExtracting → Extract (container) → Propose → AwaitConfirm (task token)
               → PrepareTrace → Trace (runner container, isolated VPC) → Confess → AwaitLock (task token)
               → Resurrect → Prove → Succeed;   any error → MarkFailed → Fail
Step Lambda (steps.ts) ── Workload Identity Federation ──► Vertex AI (Gemini)   [or Bedrock]
DynamoDB single table: project, steps, event stream (cursor), rate-limit counters (TTL)
S3 projects/<user>/<project>/: extraction, contract, traces, requirements, rounds, port, proof, export
```

## Components and interfaces
| Component | Responsibility | Requirements |
|---|---|---|
| `Platform` (projects.ts) | Project lifecycle, ownership checks on every call, limits, events | R1.2, R1.3, R2.2, R3.1 |
| api.ts | Routes; user id only from the verified token; generic 500s; GitHub token never logged | R1.1, R1.2 |
| aws.ts | DynamoDB, S3 (presigned POST, guarded prefix delete), SQS, Step Functions, Cognito verifier | R1.1, R2.1 |
| steps.ts | One function per state; failures mark the running step | R2.1, R2.2 |
| seance-stack.ts | Every resource, least privilege per function, retain in prod, clean up in dev | R3.2, R4.1 |

## Security
- Cognito access tokens verified with aws-jwt-verify; the API never trusts a user id from the body.
- Only the Step function can call a model. With Vertex, Google trusts exactly the roles `seance-dev-step` and `seance-prod-step` in this account (attribute condition on the pool), and grants them only Vertex AI User.
- The runner has no route to the internet. Buckets block public access, enforce TLS, and use SSE-S3.

## Cost
Lambda, Step Functions, SQS, DynamoDB on-demand, Cognito and the HTTP API stay inside free allowances at demo scale; no NAT gateway or interface endpoints. Estimated under $2/month on AWS plus about $0.01–0.30 of Vertex AI per run.

## Testing strategy
In-memory adapters run the whole pipeline in tests; API tests cover auth, isolation and error hygiene; CDK assertions cover lifecycle, TTL, DLQ, state order, two gates, VPC isolation, CORS/throttle, provider permissions and stage policies.
