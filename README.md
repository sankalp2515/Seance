# Séance
**Resurrect it. Prove it. Keep it honest.**

Séance turns a business-critical Excel VBA macro that nobody understands into a spec'd TypeScript app, proves the new code gives the same answers as the original macro, and keeps checking that contract on every later change, including changes made by AI coding agents.

> Status: R1 private beta, built for Kiroween 2026 (Resurrection category) with Kiro.

## How it works
1. **Summon**: upload a macro-enabled workbook. Séance extracts the VBA and flags what it cannot port (UserForms, events, file and network I/O).
2. **Confess**: you confirm the macro's inputs and outputs; Séance writes plain-English EARS requirements, each citing the VBA lines it came from.
3. **Resurrect**: Séance ports the logic to TypeScript and repairs it until it matches.
4. **Prove**: the original macro runs in a sandboxed LibreOffice on 1,000+ generated inputs; the new code must agree on every one.
5. **Contract**: export to GitHub. A GitHub Action and a Kiro hook re-run the proof on every change.

Proofs cover the generated input domain shown in each report, not every possible input.

## Repo layout
See `.kiro/steering/structure.md`. Specs live in `.kiro/specs`, steering in `.kiro/steering`, hooks in `.kiro/hooks`, custom agents in `.kiro/agents`.

## Run the oracle spike (Windows, LibreOffice installed)
```
"C:/Program Files/LibreOffice/program/python.exe" spikes/lo_vba_spike.py 1000
```

## License
MIT
