# Testament infrastructure (AWS CDK)

One stack per stage: `Seance-dev`, `Seance-prod`. The whole platform is described in [lib/seance-stack.ts](lib/seance-stack.ts).

## What it creates

| Piece | Why |
|---|---|
| S3 bucket | `uploads/` (deleted after 24 h) and `projects/` (extraction, traces, spec, port, proof, export). Private, SSE-S3, TLS only. |
| DynamoDB table | Projects, step status, event stream, rate-limit counters (TTL). |
| SQS queue + DLQ | Run requests; the starter Lambda turns each into a Step Functions execution. |
| Step Functions | extract → propose → wait for confirm → trace → confess → wait for lock → resurrect → prove. Any error marks the running step failed. |
| Lambdas | `Api`, `Starter`, `Step` (one bundle, `infra/dist/pipeline`), `Extractor` and `Runner` (containers). The runner sits in an isolated VPC with no route to the internet; S3 is reached through a gateway endpoint. Only `Step` calls a model. |
| Model | Gemini 3.1 Pro on Vertex AI by default. `Step` runs as the fixed role `seance-<stage>-step`; Google's Workload Identity pool trusts exactly that role and exchanges its AWS credentials for a short-lived Google token. No Google key is stored anywhere. `-c provider=bedrock` switches to Claude on Bedrock. |
| Cognito | Email sign-up and sign-in for the web app. |
| HTTP API | CORS limited to the web origin; throttled at 20 req/s (burst 50). |

## Deploy

Needs AWS credentials that can deploy CloudFormation (for a personal account, AdministratorAccess on the deploying user), Docker running (the two container images are built during deploy), and the Google side set up once:

```powershell
gcloud iam workload-identity-pools create seance --project=<gcp-project> --location=global
```

```powershell
gcloud iam workload-identity-pools providers create-aws aws-lambda --project=<gcp-project> --location=global --workload-identity-pool=seance --account-id=<aws-account> --attribute-condition="attribute.aws_role in ['arn:aws:sts::<aws-account>:assumed-role/seance-dev-step','arn:aws:sts::<aws-account>:assumed-role/seance-prod-step']"
```

Then grant `roles/aiplatform.user` to `principalSet://iam.googleapis.com/projects/<gcp-number>/locations/global/workloadIdentityPools/seance/attribute.aws_role/arn:aws:sts::<aws-account>:assumed-role/seance-<stage>-step` for each stage, and put `gcpProject` and `gcpAudience` in `cdk.json` context (both are identifiers, not secrets).

```powershell
npx -y pnpm@9.15.4 --filter @testament/infra exec cdk bootstrap
```

```powershell
npx -y pnpm@9.15.4 --filter @testament/infra run deploy -- -c stage=dev
```

Production takes the web origin:

```powershell
npx -y pnpm@9.15.4 --filter @testament/infra run deploy -- -c stage=prod -c webOrigin=https://your-domain
```

Other context values: `provider` (`vertex` default, or `bedrock`), `modelId` (default `gemini-3.1-pro-preview` on Vertex, `anthropic.claude-opus-5-5` on Bedrock), `gcpLocation` (default `global`), `traceCount` (default 1000), `warmRunner` (pings the runner every 5 minutes; on by default in prod).

## Check without deploying

```powershell
npx -y pnpm@9.15.4 --filter @testament/infra test
```

```powershell
npx -y pnpm@9.15.4 --filter @testament/infra synth -- -c stage=dev
```
