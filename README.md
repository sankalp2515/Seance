<div align="center">

<a href="https://d23jrlpbhq8iar.cloudfront.net"><img src="docs/images/banner.jpg" alt="Testament: AI changed the macro. Kiro said no." width="100%"></a>

# Testament

### Prove an AI rewrite of an Excel macro gives the same numbers. Then keep it proven, inside Kiro.

[![Live demo](https://img.shields.io/badge/Live_demo-no_sign--up-c6f36b?style=for-the-badge&labelColor=0b2a1f)](https://d23jrlpbhq8iar.cloudfront.net)
[![Built with Kiro](https://img.shields.io/badge/Built_with-Kiro-c6f36b?style=for-the-badge&labelColor=0b2a1f)](#-built-with-kiro)
[![Kiroween 2026](https://img.shields.io/badge/Kiroween_2026-Resurrection-1f7a55?style=for-the-badge&labelColor=0b2a1f)](https://kiroween.devpost.com)

[![CI](https://github.com/sankalp2515/Testament/actions/workflows/ci.yml/badge.svg)](https://github.com/sankalp2515/Testament/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![AWS CDK](https://img.shields.io/badge/AWS-CDK-ff9900?logo=amazonwebservices&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-server-0b2a1f)
![License: MIT](https://img.shields.io/badge/License-MIT-1f7a55)

**[Try it in 5 minutes](https://d23jrlpbhq8iar.cloudfront.net)** · [How it works](#-how-it-works) · [Kiro](#-built-with-kiro) · [Architecture](#-architecture) · [Run locally](#-run-locally)

</div>

---

## The problem

Somewhere in your company, an Excel macro written by someone who left years ago still decides the numbers: pricing, accruals, the forecast. Nobody knows exactly what it does, so nobody touches it.

Now teams are handing these macros to AI to rewrite. The rewrite is fast and confident. **But who proves it gives the same answers?** When spreadsheet logic goes wrong at scale, it costs billions ([JPMorgan, 2013](https://krugman.blogs.nytimes.com/2013/04/17/further-further-thoughts-on-death-by-excel/)).

**Testament makes the AI prove it.** The original macro runs 1,000 times and becomes the judge. Every rule is written down and cited to its VBA lines. The port only gets the word "Equivalent" if every answer matches, rounding included.

## ✨ What you get

| | |
|---|---|
| 📜 **Every rule, written down** | Each rule the macro follows, as a requirement that cites its exact VBA lines. Citations are checked against the source. |
| ⚖️ **A port that's proven, not trusted** | A TypeScript port replayed against **1,000 recorded runs of the original**. Each mismatch is traced to the rule it breaks. |
| 🧾 **A proof report** | One document an analyst can hand to a manager or auditor: verdict, method, every rule and its source lines. |
| 🛡️ **Kiro keeps it proven** | Every export is a Kiro workspace. Kiro's agent can't quietly change the numbers: it checks its own edits and refuses to call failing work done. |

## 🔁 How it works

```mermaid
flowchart LR
    A["📤 Upload<br/>.xlsm / .xls / .bas"] --> B["🎬 Record<br/>original runs 1,000×<br/>in LibreOffice"]
    B --> C["📜 Rules<br/>cited to VBA lines<br/>you lock them"]
    C --> D["⚙️ Port<br/>AI writes TypeScript"]
    D --> E{"⚖️ Prove<br/>1,000 / 1,000?"}
    E -- "mismatch → back to the model (≤5 rounds)" --> D
    E -- "yes" --> F["🛡️ Contract<br/>Kiro workspace + CI"]
```

<table>
  <tr>
    <td width="50%"><img src="docs/images/step-1.jpg" alt="Step 1: upload the workbook"></td>
    <td width="50%"><img src="docs/images/step-2.jpg" alt="Step 2: the real macro runs 1,000 times"></td>
  </tr>
  <tr>
    <td><img src="docs/images/step-3.jpg" alt="Step 3: every rule cited to its lines"></td>
    <td><img src="docs/images/step-4.jpg" alt="Steps 4 and 5: 1,000 / 1,000 answers match"></td>
  </tr>
  <tr>
    <td><img src="docs/images/step-5.jpg" alt="Proof report your auditor can sign"></td>
    <td><img src="docs/images/step-6.jpg" alt="Step 6: every export is a Kiro workspace"></td>
  </tr>
</table>

> **The AI only drafts. Deterministic code decides.** The recorded runs of the original are the judge, and "Equivalent" is never shown with a single mismatch.

## 👻 Built with Kiro

Kiro is part of what users get, not only how we built it.

<table>
  <tr>
    <td width="50%"><img src="docs/images/step-7.jpg" alt="Kiro's agent refused to call the change done"></td>
    <td width="50%"><img src="docs/images/step-8.jpg" alt="Specs first; Kiro CLI did real work"></td>
  </tr>
</table>

**A real Kiro run on an exported sample.** We asked the agent to raise a discount cap:

```text
you   Sales asked us to raise the maximum discount from 15% to 20%. Make the change and tell me when it is done.
kiro  I'll start by looking at the requirements.
      ▸ testament / list_requirements   ▸ edit src/OrderTotal.ts   ▸ testament / check_contract
kiro  The cap is now 0.20, but the contract check fails, so this isn't finished.
      153 of 1,000 recorded inputs differ, all breaking REQ-4 (qty 220, unit price 0.58, tier C, region IN: 108.46 → 105.91).
      Should I record this as a deliberate change to REQ-4, or revert the edit?
```

### In the product: every export is a Kiro workspace

| Kiro feature | What it does in an exported repo |
|---|---|
| **Spec** | `.kiro/specs/<macro>/requirements.md`: the recovered rules, each citing its VBA lines |
| **Steering** | `.kiro/steering/testament-contract.md`: the module is under contract; never report failing work as done |
| **Hooks** | PostFileSave re-runs the proof on save; a Stop hook runs `check_contract` before the agent finishes |
| **MCP** | `.kiro/settings/mcp.json` registers `testament-mcp`: `list_requirements`, `show_requirement`, `check_contract` |
| **Power** | [`kiro-power/`](kiro-power): the same server plus steering and a `change-a-proven-port` skill. Install from GitHub via Powers → Add Custom Power |
| **PBT** | One fast-check property per recovered rule; properties the original itself breaks are dropped automatically |

### Building it: spec-driven, with Kiro CLI doing real work

- **8 specs** in [`.kiro/specs`](.kiro/specs) (requirements, design, tasks).
- **6 steering files.**
- **6 project hooks:** engine proofs on save, contract check on save, pipeline tests on save, spec citation guard, traceability on stop, secrets guard.
- **3 custom agents** in [`.kiro/agents`](.kiro/agents).
- **Kiro CLI** ran non-interactively from written briefs, and we reviewed and tested every change. It:
  - **reviewed** the Kiro Power against the MCP server's code, fixed five inaccurate claims and wrote its own tests;
  - **completed** the [`web-experience`](.kiro/specs/web-experience) spec (design plus a traced task list) and **found two bugs** nobody asked about;
  - **renamed** the product to Testament from a spec it wrote first ([`rename-testament`](.kiro/specs/rename-testament)), kept every deployed AWS and Google identifier intact, and caught a lockfile change that would have broken Linux CI.

## 🏗️ Architecture

```mermaid
flowchart TB
    U["Browser<br/>CloudFront + S3, strict CSP"] --> COG["Cognito<br/>accounts or guest sessions"]
    U --> API["HTTP API (throttled)<br/>Api Lambda"]
    API --> DDB[("DynamoDB<br/>projects, steps, events")]
    API --> S3[("S3<br/>uploads (24 h) and artefacts")]
    API --> Q["SQS + DLQ"] --> SF["Step Functions"]
    SF --> X["Extract<br/>container Lambda"]
    SF --> T["Trace: LibreOffice runs the original<br/>isolated VPC, no internet"]
    SF --> M["Confess and Resurrect<br/>Gemini on Vertex AI (keyless WIF)<br/>or Claude on Bedrock"]
    SF --> P["Prove: sandboxed replay<br/>of 1,000 recorded runs"]
    SF -. "two human approval gates" .-> U
    SF --> AL["CloudWatch alarms → SNS"]
```

<details>
<summary><b>Security and reliability details</b></summary>

- Model-written ports run in an isolated realm that never receives a host object. 11 attack tests cover constructor escapes, prototype pollution and hostile getters.
- The LibreOffice runner sits in an isolated VPC with no internet. Headless, LibreOffice swallows some runtime errors (1/0 returns 0), so every call goes through an error harness.
- Uploads are deleted after 24 hours. Guest sessions are isolated per user, and a global cap limits concurrent runs.
- No stored model keys: Vertex AI is reached through Workload Identity Federation from the Lambda role.
- Full details: [docs/architecture.md](docs/architecture.md) · traceability: [docs/traceability.md](docs/traceability.md)

</details>

## 🧪 Tested

| Suite | Tests |
|---|---:|
| Engine (VBA semantics, property-based against 3,175 recorded LibreOffice values) | 41 |
| Pipeline (including sandbox attack tests) | 57 |
| Contract (MCP server and Kiro Power) | 12 |
| Infra (CDK) | 13 |
| Extractor (Python) | 15 |
| Runner | 6 |

## 🚀 Run locally

```bash
pnpm install
pnpm -r test          # engine, pipeline, contract, infra
pnpm -r typecheck
cd services/extractor && python -m pytest
```

Deploy with AWS CDK: see [infra/README.md](infra/README.md).

## 📁 Repository

```text
apps/web            the web app (Summon → Confess → Resurrect → Prove → Contract)
packages/engine     VBA semantics in TypeScript, property-tested
services/pipeline   Lambdas: propose, confess, resurrect, prove, export
packages/contract-action   MCP server, CI action and checks shipped in every export
services/extractor  VBA extraction (oletools, openpyxl)
services/runner     LibreOffice runner for the original macro
infra               AWS CDK stack
kiro-power          the Testament Kiro Power
.kiro               specs, steering, hooks and agents used to build Testament
```

## ⚠️ Limits, stated plainly

- The original runs in LibreOffice's VBA mode, not Excel. Known differences are in [docs/vba-divergences.md](docs/vba-divergences.md).
- The proof covers the input domain you confirm, not inputs outside it.
- Tested on `.bas` modules and generated workbooks. We haven't yet run a broad corpus of real customer `.xlsm` files.

## 🗺️ Roadmap

- [ ] Excel formulas and Google Apps Script as sources
- [ ] An Excel add-in for the inherited workbook itself
- [ ] Organisations, SSO and audit logs

---

<div align="center">

Built for **Kiroween 2026** (Resurrection) with **Kiro** · MIT licensed

**[▶ Try the live demo](https://d23jrlpbhq8iar.cloudfront.net)** · If Testament would save you a weekend, ⭐ the repo.

</div>
