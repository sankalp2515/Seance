---
inclusion: always
---
# Tech
- Language: TypeScript everywhere except the extractor (Python 3.12: oletools, openpyxl) and the oracle runner (LibreOffice bundled Python + UNO).
- Web: Next.js (App Router) on AWS Amplify Hosting, Tailwind. Auth: Amazon Cognito.
- Pipeline: AWS Step Functions orchestrating Lambdas; SQS for job intake; S3 for uploads/traces/exports (lifecycle delete); DynamoDB single table.
- Oracle runner: LibreOffice headless in a Lambda container image (fallback ECS Fargate). No network, /tmp only, hard time and memory caps.
- LLM: Claude on Amazon Bedrock, called only from the pipeline, with a per-project token budget.
- Tests: vitest + fast-check (property-based) for all engine code; every engine module ships properties, not just examples.
- Infra: AWS CDK (TypeScript) in /infra. Secrets in SSM Parameter Store, never in the repo.
- Package manager: pnpm workspaces.
