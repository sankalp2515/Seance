# Implementation Plan: platform

- [x] 1. Platform core with in-memory adapters: projects, steps, events, ownership checks
  - _Requirements: 1.2, 1.3, 2.2_
- [x] 2. Limits: 10 uploads/hour, 20 runs/day (TTL counters)
  - _Requirements: 3.1_
- [x] 3. HTTP API router with Cognito verification and isolation tests
  - _Requirements: 1.1, 1.2_
- [x] 4. AWS adapters: DynamoDB, S3 presigned POST, SQS, Step Functions, Cognito
  - _Requirements: 1.1, 2.1_
- [x] 5. Lambda entry points (api, starter, step) and esbuild bundle
  - _Requirements: 2.1_
- [x] 6. CDK stack: storage, queue, Cognito, functions, isolated runner VPC, state machine with two gates, HTTP API
  - _Requirements: 2.1, 3.2, 4.1_
- [x] 7. Model provider wiring: Vertex AI over Workload Identity Federation (default), Bedrock switch
  - _Requirements: 4.1_
- [ ] 8. First deploy of Seance-dev and a live end-to-end run
  - _Requirements: 2.1, 4.1_
- [ ] 9. Deploy Seance-prod with the web origin and a judge test account
  - _Requirements: 1.1, 4.1_
