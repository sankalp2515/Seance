# Design: living-contract

## Overview
A port that is right today can be broken tomorrow by a person or an AI agent. The living contract keeps the proof running after Testament is done: the exported repository carries its golden traces, its requirements and a checker that runs in CI and on save in Kiro, and names the requirement a change breaks.

## Architecture
```
export.ts ─► repo files: src/<Port>.ts, contract.json, traces.json, .kiro/specs/<macro>/requirements.md,
             .kiro/steering, .kiro/hooks/testament-contract.json, test/contract.test.ts (properties),
             .github/workflows/testament-contract.yml, README, LICENSE, testament.json (manifest)
          ─► zip download, or push to a new GitHub repo the user owns (one commit)

packages/contract-action (testament-contract)
  check.ts   load manifest → load port → engine checkEquivalence → explainMismatch per failure
  report.ts  terminal and markdown reports: requirement id, one failing input, old vs new
  github.ts  sticky PR comment, step summary, exit 1 on failure
  cli.ts     --manifest / --module (Kiro hook) / discover every testament.json
```

## Components
| Component | Responsibility | Requirements |
|---|---|---|
| export.ts | Builds the repo, zips it, pushes it via the GitHub API with the user's token (never stored or logged) | R1.1, R1.2 |
| contract-action | Runs the oracle and properties on PRs; comments with the broken requirement | R2.1–R2.3 |
| Kiro hook | PostFileSave on src/*.ts runs the contract, so agent edits are caught before commit | R3.1 |

## Testing strategy
The acceptance test plants the classic regression, removing the 15% discount cap, and checks the action fails naming the cap requirement with an input that shows it. Export tests unzip the archive with standard tools and check every file.
