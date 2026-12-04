# Séance

**For the analyst who inherited an Excel macro nobody understands: every rule it follows written down and cited to its line, a TypeScript port, and proof the port gives the same answer on 1,000 runs of the original. Then it stays proven.**

Live: **https://d23jrlpbhq8iar.cloudfront.net** · No sign-up: the app opens a private guest session. Click **Run the sample** and approve the two steps (about 5 minutes end to end).

## The problem

Business logic still runs in VBA macros whose author has left: pricing, accruals, forecasts. The person who inherits one can't safely change it, and any rewrite (by a contractor, a developer or an AI) may silently change the numbers. People say this in their own words on [r/excel](https://www.reddit.com/r/excel/comments/eruqge/i_inherited_a_task_from_someone_who_has_left_the/), [r/vba](https://www.reddit.com/r/vba/comments/zqpcy1/inherited_an_excel_sheet_need_to_make_changes_to/) and [r/datascience](https://www.reddit.com/r/datascience/comments/t42nl0/excelvba_horror_stories/); [Stack Overflow](https://stackoverflow.com/questions/65655568/converting-vba-script-to-python-script) has rewrites whose results come out different. When spreadsheet logic is wrong at scale, it costs billions ([JPMorgan London Whale](https://krugman.blogs.nytimes.com/2013/04/17/further-further-thoughts-on-death-by-excel/)).

## What it does

| Step | What happens | Who decides |
|---|---|---|
| **Summon** | Upload `.xlsm`, `.xls` or `.bas`. Every VBA module is extracted; anything that can't be ported (UserForms, file I/O, COM, Shell…) is flagged first. | You confirm the input ranges (the contract). |
| **Confess** | The original macro runs **1,000 times in LibreOffice** on generated inputs, boundaries included. The model writes each rule as an EARS requirement citing its VBA lines; citations are checked against the source. | You edit and lock the rules. |
| **Resurrect** | The model writes a TypeScript port; every recorded run is replayed; mismatches go back to the model, up to five rounds. | Nothing is hidden: the best version is shown with its mismatches. |
| **Prove** | Every recorded run compared, rounding included. Each difference is traced to the rule it breaks. | "Equivalent" only with ≥100 runs and zero mismatches. |
| **Contract** | Export a repository (zip or a new GitHub repo) that keeps re-proving itself on every pull request **and inside Kiro**: an MCP server gives Kiro's agent `list_requirements`, `show_requirement` and `check_contract`; a hook re-checks on save; steering tells the agent never to report work done while the contract fails. | Your team, forever. |

The AI only drafts. Deterministic code decides: the recorded runs of the original are the judge.

## How Kiro is used

- **Inside the product:** every export is a Kiro workspace: `.kiro/specs/<macro>/requirements.md` (the recovered rules), `.kiro/steering/seance-contract.md`, `.kiro/hooks/seance-contract.json` (PostFileSave check + a Stop hook before the agent finishes) and `.kiro/settings/mcp.json` registering the `seance-mcp` server.
- **As a Kiro Power:** [`kiro-power/`](kiro-power) packages the same MCP server with an overview, steering and a `change-a-proven-port` skill. In Kiro: Powers → Add Custom Power → Import power from GitHub, with this repository's URL and the `kiro-power` folder. It activates when you mention a VBA macro, an Excel port or the contract.
- **To build it:** seven specs in [`.kiro/specs`](.kiro/specs) (requirements, design, tasks), six steering files, project hooks (engine proofs on save, contract check on save, spec citation guard, traceability on stop, a secrets guard) and three custom agents in [`.kiro/agents`](.kiro/agents).

## Architecture

```
Browser (CloudFront + S3, strict CSP) ── Cognito (accounts or isolated guest sessions)
   │
   ├─ HTTP API (throttled) ── Api Lambda ── DynamoDB (projects, steps, events, limits)
   │                                    └── S3 (uploads deleted after 24 h; artefacts)
   └─ presigned upload ── S3
SQS (+DLQ) ── Starter ── Step Functions:
   Extract (container) → Propose → [you confirm] → Trace (LibreOffice container, isolated VPC, no internet)
   → Confess (model) → [you lock] → Resurrect (model + sandboxed replay) → Prove → Export
Model: Gemini on Vertex AI via keyless Workload Identity Federation (Claude on Bedrock behind the same switch)
Alarms: dead-lettered starts, failed/timed-out runs, API and step errors → SNS
```

Details, data model, API, security and failure modes: [docs/architecture.md](docs/architecture.md).

## Run and test

```bash
pnpm install
pnpm -r test          # engine, pipeline (incl. sandbox attack tests), contract, infra
pnpm -r typecheck
cd services/extractor && python -m pytest
```

Deploy (AWS CDK): see [infra/README.md](infra/README.md).

## Limits, stated plainly

- The original runs in LibreOffice's VBA mode, not Excel; known differences are in [docs/vba-divergences.md](docs/vba-divergences.md).
- The proof covers the generated input domain you confirm, not inputs outside it.
- Tested on `.bas` modules and generated workbooks; a broad corpus of real customer `.xlsm` files has not been run yet.

MIT licensed.
