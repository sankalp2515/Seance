# Design: oracle-runner (services/runner)

## Overview
The runner is how Testament gets ground truth: it runs the customer's original VBA, unchanged, in headless LibreOffice and records what it returns for each generated input. Those golden traces are what every port is judged against. Excel is not available on Linux; LibreOffice with `Option VBASupport 1` runs the same code, and every known difference is written down in docs/vba-divergences.md.

## Architecture
```
Step Functions Trace ──► Runner Lambda (container, isolated VPC, no internet; S3 via gateway endpoint)
  runner.py
    start soffice headless (HOME=/tmp), open a blank document or the workbook copy
    inject each module as Basic with "Option VBASupport 1"
    Function: call via the document script provider per input
    Sub: write mapped input cells, run, read mapped output cells
    per-call VBA errors recorded through an error harness; batch continues
    wall-clock cap → kill soffice, report the last input
  ──► S3 projects/<user>/<project>/traces.json
```

## Components
| Component | Responsibility | Requirements |
|---|---|---|
| `runner.py` | Inject, call, collect, error harness, timeout | R1.1–R1.3, R2.2 |
| `handler.py` | Lambda entry: read job from S3, run, write traces; warm-up ping starts soffice and reports its startup time; soffice stays up between warm calls | R3.1, R3.2 |
| Dockerfile | LibreOffice base, HOME=/tmp, read-only root | R2.1, R3.1 |
| CDK | 2 GB, 120 s, isolated subnets, no NAT/IGW, S3 gateway endpoint, optional 5-minute warm ping | R2.1, R3.2 |

## Error handling
Headless LibreOffice swallows some runtime errors (1/0 returns 0), so each call goes through a Basic error harness that returns the VBA error text. A hang is killed at the cap and named.

## Testing strategy
Runner tests run inside the real container with `--network none --read-only --memory 2g`: 1,000 calls equal the engine's fixtures; Sub-style cell mapping; per-input errors; infinite loop killed; network call fails.
