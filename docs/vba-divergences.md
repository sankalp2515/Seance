# VBA semantics: what is verified, and against what

Testament's oracle runs the original macro in LibreOffice's VBA mode (`Option VBASupport 1`). LibreOffice is a stand-in for Excel, so every helper in `@testament/engine` is pinned to recorded LibreOffice outputs, and this page lists what has and has not been confirmed in Excel itself.

Fixtures: `packages/engine/test/fixtures/vba-helpers.lo.json` (3,175 calls), recorded by `packages/engine/scripts/record_lo_fixtures.py`.

| Behaviour | LibreOffice (recorded) | Excel VBA | Status |
|---|---|---|---|
| `Round` = half-even on the binary product x·10ⁿ | yes, 1,288 cases | expected the same (documented VBA behaviour) | confirm on Excel |
| `CLng`/`CInt` half-even, overflow error 6 | yes | same | confirm on Excel |
| `CCur` rounds the exact binary value at 4 dp | yes | unknown | **confirm on Excel** |
| `Mod`, `\` round operands to Long; error 11 on 0 | yes | same | confirm on Excel |
| `CDbl("")` → error 13 | yes | same | confirm on Excel |
| `CDbl("&HFFFF")` → 65535 (unsigned) | yes | possibly -1 (16-bit signed) | **open question** |

Rule: a fixture whose behaviour is marked "open question" must not be used as the only evidence for a customer-facing proof. The proof report should say "verified against LibreOffice VBA mode" until the Excel row is confirmed.

How to confirm on Excel: run `HELPERS` from the recorder script in an Excel VBA module on Windows, export the same JSON shape, and diff it with the LibreOffice file.
