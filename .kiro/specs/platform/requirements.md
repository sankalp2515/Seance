# Requirements: platform (infra + auth + jobs)
Covers P1, P3, basic P4 and AWS infra.

## R1 Auth and isolation
1. THE SYSTEM SHALL require Cognito sign-in (email) for all project routes.
2. Every read and write SHALL be scoped to the caller's user id; a test proves user B cannot read user A's project.
3. Users SHALL be able to delete a project and all its artefacts.

## R2 Jobs
1. WHEN a step is requested THE SYSTEM SHALL enqueue it (SQS) and orchestrate the pipeline in Step Functions: extract → scan → (await confirm) → trace → confess → (await lock) → resurrect/repair → prove.
2. THE SYSTEM SHALL persist step status in DynamoDB and expose it for streaming.

## R3 Limits and retention
1. THE SYSTEM SHALL rate-limit uploads (10/hour/user) and pipeline runs (20/day/user) in R1.
2. Source workbooks SHALL be deleted from S3 within 24 h by lifecycle rule; traces keep synthetic inputs only.

## R4 Infra as code
1. All AWS resources SHALL be defined in CDK (TypeScript) with one `cdk deploy` per stage (dev, prod).
