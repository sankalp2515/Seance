---
inclusion: fileMatch
fileMatchPattern: ["packages/engine/**", "services/**", "**/*.bas", "**/*vba*"]
---
# VBA semantics the port must preserve
Learned in the spike (spikes/lo_vba_spike.py) and confirmed against 3,175 recorded LibreOffice calls (packages/engine/test/fixtures/vba-helpers.lo.json):
- `Round(x, n)` multiplies |x| by 10^n in binary floating point and rounds that double half to even. It is NOT decimal banker's rounding and NOT Math.round: Round(2.345, 2) = 2.35 (product 234.50000000000003), Round(12.345, 2) = 12.34 (product 1234.5, a tie, goes to even), Round(0.285, 2) = 0.28. Always use `vbaRound` from @testament/engine; never hand-write rounding in a port.
- `CLng`/`CInt` round half to even the same way, then raise error 6 (Overflow) outside the type's range.
- `CCur` rounds the exact binary value to 4 decimals (CCur(0.00005) = 0.0001 because that double sits just above the tie). Use `vbaCCur`.
- `Mod` and `\` round both operands to Long first (7.5 Mod 3 = 2, 7 Mod 0.4 raises error 11); Mod takes the dividend's sign. Use `vbaMod` / `vbaIntDiv`.
- `Int` floors, `Fix` truncates toward zero (Int(-2.5) = -3, Fix(-2.5) = -2).
- Coercion: Empty → 0, True → -1, "" → error 13 (type mismatch), " 12 " → 12. Use `vbaCDbl` / `vbaCBool` / `vbaCStr`.
- Long overflows at 2^31 (error 6, no wrap). Currency is fixed-point, 4 decimals. Dates are doubles, day 0 = 1899-12-30, time fraction stays positive for negative serials.
- String compare depends on `Option Compare`; default is Binary.
- Select Case falls through to Case Else, never to the next case.
- Where LibreOffice and Excel may differ, docs/vba-divergences.md says so. Check it before trusting a fixture.
Runner rules
- Do not rely on LibreOffice importing vbaProject.bin. Inject the olevba-extracted source as a Basic module with `Option VBASupport 1` into the loaded workbook, then call through the document script provider.
- One soffice process per batch, connected over a named pipe (sockets are blocked in some sandboxes). Measured: 500–750 calls/s locally.
