---
inclusion: always
---
# Structure
- apps/web: Next.js product UI and route handlers
- packages/engine: pure TypeScript core (contract model, input generators, equivalence oracle, report, mismatch→REQ tracing). No AWS imports.
- packages/contract-action: the `testament-contract` GitHub Action
- services/extractor: Python Lambda (VBA + workbook structure → JSON)
- services/runner: LibreOffice container (runs VBA on input batches → golden traces)
- services/pipeline: Lambda handlers for Step Functions steps (spec, port, repair)
- infra: CDK app
- samples: public-domain/own sample workbooks used in tests and onboarding
- .kiro: specs, steering, hooks, agents (never gitignored)
Rules: engine stays pure and fully property-tested; services depend on engine, never the reverse.
