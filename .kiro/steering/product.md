---
inclusion: always
---
# Product: Testament
Resurrect it. Prove it. Keep it honest.

Testament turns a business-critical Excel VBA macro that nobody understands into a spec'd, modern TypeScript app, proves the new code gives the same answers as the old macro across a generated input domain, and keeps checking that contract on every later change (human or AI).

Primary user: the FP&A analyst or ops engineer who inherited a macro whose author left.
Main alternatives: hand rewrite; syntax-only converters (VBAtoPython); AWS Transform custom (one-time enterprise migration). Our difference: the proof keeps running after migration.

Product rules
- Never claim equivalence beyond what was tested. Every proof shows N, the seed, and the input domain.
- Flag what we cannot port (UserForms, events, file/network I/O, Win32 API). Honesty is the product.
- User data is sensitive: delete source workbooks after processing by default; generate synthetic inputs only.
- Copy is plain and specific. The testament theme names the steps (Summon, Confess, Resurrect, Prove, Contract); it never hides what a button does.
