# Implementation Plan: ingest

- [x] 1. Upload validation and presigned POST (5 min, ≤20 MB, exact key, SSE)
  - _Requirements: 1.1_
- [x] 2. Rejection messages for wrong type, too large, no VBA, .xlsb (with how to export)
  - _Requirements: 1.2, 1.3_
- [x] 3. Module extraction with oletools
  - _Requirements: 2.1_
- [ ] 3.1 Test with a real Excel-authored .xlsm that contains VBA
  - _Requirements: 2.1_
- [x] 4. Workbook structure with openpyxl (sheets, ranges, names, validation, ≤50 sample rows)
  - _Requirements: 2.2_
- [x] 5. Procedure parsing: params, declared types, continuations, suffixes, Optional defaults, spans (property test, 200 random modules)
  - _Requirements: 2.3_
- [x] 6. Coverage scan with reasons and transitive flagging
  - _Requirements: 3.1_
- [x] 7. Coverage shown before the confirm gate; flagged procedures excluded from contracts
  - _Requirements: 3.2_
- [x] 8. Container image (public.ecr.aws/lambda/python:3.12) and handler
  - _Requirements: 2.1, 2.2_
