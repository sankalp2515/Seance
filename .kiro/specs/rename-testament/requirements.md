# Requirements: rename-testament
Source: the owner's brief (kiro-rename-brief.md). The product is renamed from Séance to Testament. A testament is what a departed author leaves behind, and it is proof.

## R1 Brand text
1. THE SYSTEM SHALL show the name Testament (TESTAMENT in capitals) in every user-visible place: apps/web (wordmark, copy, titles, meta tags, favicon title, footer), README.md, docs/, infra/README.md, .kiro/ (specs, steering, agents, hooks), kiro-power/, samples, comments and log messages.
2. THE SYSTEM SHALL rewrite copy that used the séance metaphor so it reads naturally ("Run the proof", "Your projects") and SHALL keep the stage names Summon, Confess, Resurrect, Prove, Contract.

## R2 Package scope
1. THE SYSTEM SHALL name every workspace package under the scope @testament (engine, contract-action, pipeline, infra) in package.json files, imports and tests.
2. WHEN the scope changes THE SYSTEM SHALL refresh pnpm-lock.yaml and workspace links with pnpm install.

## R3 Export format
1. THE SYSTEM SHALL write and read the manifest as testament.json and the exported folder as testament/ (contract, traces, properties, source, proven, vendor).
2. THE SYSTEM SHALL name the bins testament-contract and testament-mcp, the steering file testament-contract.md, the hook file testament-contract.json, the hooks testament-*, the MCP server key testament, the MCP serverInfo name testament-contract, the workflow file and job testament-contract, and the stamp "Dropped by Testament".
3. THE SYSTEM SHALL rename samples/order-pricing/seance.json to testament.json and .kiro/hooks/seance-hooks.json to testament-hooks.json.

## R4 Kiro Power
1. THE SYSTEM SHALL name the power testament-contract in kiro-power/plugin.json, use the keyword testament, point the repository at https://github.com/sankalp2515/Testament, and use the server key testament in kiro-power/mcp.json.
2. THE SYSTEM SHALL keep the tool names list_requirements, show_requirement and check_contract.

## R5 Browser storage
1. THE SYSTEM SHALL use the storage keys testament-theme, testament-auth, testament-email, testament-guest-error and testament-next.

## R6 Vendored files
1. WHEN the sources are renamed THE SYSTEM SHALL regenerate the vendored files with node infra/scripts/build-vendor.mjs, and a second run SHALL produce no diff.

## R7 Kept identifiers (deployed infrastructure)
1. THE SYSTEM SHALL NOT change anything in infra/lib/seance-stack.ts or infra/bin/seance.ts that becomes an AWS name or id (stack names, construct ids, role names, resource names, GUEST_SALT), nor those file names.
2. THE SYSTEM SHALL NOT change infra/cdk.json (the Google pool id is inside gcpAudience).
3. THE SYSTEM SHALL NOT rename the Python packages seance_extractor and seance_runner or their Docker setup.
4. THE SYSTEM SHALL NOT rename the repository folder, nor touch git history, nor commit, nor deploy, nor edit files outside the repository.

## R8 Acceptance
1. WHEN the work is done THE SYSTEM SHALL list in tasks.md every remaining match of the old name and why it stays.
2. pnpm -r test and pnpm -r typecheck SHALL pass, and python -m pytest -q in services/extractor SHALL pass.
