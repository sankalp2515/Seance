# Design: ingest (services/extractor + upload)

## Overview
Ingest turns an uploaded workbook into a JSON description the rest of Testament can trust: VBA modules, procedures with typed parameters and line spans, sheet structure, and a coverage report saying which procedures can be ported and why others cannot. It runs as a Python container Lambda because oletools and openpyxl are the best tools for the job.

## Architecture
```
browser ──presigned POST (5 min, ≤20 MB, exact key, SSE)──► S3 uploads/<user>/<project>/<file>
Step Functions Extract ──► Extractor Lambda (container)
   upload.py   type + magic-byte checks, size, .xlsb guidance
   source.py   oletools: modules (name, type, source, lines)
   extract.py  procedures: Sub/Function, params with declared types, ByRef/Optional/defaults, spans
   workbook.py openpyxl: sheets, used ranges, named ranges, data validation, ≤50 sample rows
   coverage.py portable vs flagged with reasons, propagated through the call graph
──► S3 projects/<user>/<project>/extraction.json
```

## Components and interfaces
| Component | Responsibility | Requirements |
|---|---|---|
| `Platform.createProject` (pipeline/platform) | Validates name/size/type, rate limits, issues the presigned POST | R1.1–R1.3 |
| `upload.py` | Server-side recheck of extension and magic bytes; messages say what is wrong and how to export a macro-enabled copy | R1.2, R1.3 |
| `source.py`, `extract.py` | Module and procedure extraction, including line continuations, type suffixes, Optional defaults | R2.1, R2.3 |
| `workbook.py` | Structure only, sample rows capped at 50 per sheet | R2.2 |
| `coverage.py` | Flags UserForm, Workbook_/Worksheet_ events, file I/O, CreateObject/Declare, Shell/SendKeys, ActiveX; a caller of a flagged procedure is flagged too | R3.1 |
| Confirm gate (Step Functions) | Coverage is shown before any contract or port; flagged procedures cannot be chosen | R3.2 |

## Data model
`Extraction`: `{ modules[], procedures[{ module, name, kind, params[], start_line, end_line, portable, reasons[] }], sheets[], names[], validations[] }`

## Error handling
Every rejection is a sentence a finance analyst can act on ("This is an .xlsb file. In Excel choose File > Save As > Excel Macro-Enabled Workbook (.xlsm) and upload that."). Parsing never crashes on odd VBA: a property test feeds 200 random modules.

## Testing strategy
pytest with fixtures for each upload rejection, each coverage category and transitive flagging; a property test for random modules; the order-pricing sample end to end.
