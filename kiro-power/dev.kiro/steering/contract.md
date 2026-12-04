---
inclusion: always
---
# Working under a Testament contract

- The recorded runs of the original macro decide what is correct, not the spec text and not the agent's reading of the code.
- Never report a task done while `check_contract` fails. Report the failing rule and input instead.
- A change that is meant to alter behaviour (a new discount, a fixed bug in the original) is a new contract: say so to the developer, update the rule in `.kiro/specs/<macro>/requirements.md`, and let them re-record or re-lock. Do not edit `testament/traces.json` or `testament/contract.json` by hand.
- VBA `Round` rounds half to even on the binary double (`Round(2.5) = 2`, `Round(2.345, 2) = 2.35`). Import `vbaRound` from `@testament/engine`; never use `Math.round` or `toFixed`.
- Keep the `// REQ-n` tags on the lines that implement each rule: `show_requirement` lists the tagged lines, and the checker uses the tags to name the rule a change broke.
