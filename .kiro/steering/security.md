---
inclusion: always
---
# Security rules
- Uploaded workbooks are untrusted code. Only the runner may execute them, inside the sandbox (no network, read-only image, /tmp scratch, 60 s and 2 GB caps per batch).
- Never log workbook contents or cell values; log ids and counts only.
- Every data access is scoped by the Cognito user id; add a test proving user B cannot read user A's project.
- Presigned S3 URLs expire in 5 minutes; uploads limited to 20 MB and to .xlsm/.xls/.bas.
- LLM prompts include code and spec only, never real cell data.
