# Requirements: ingest (services/extractor + upload)
Covers E1 (upload + extraction) and E2 (coverage scan).

## R1 Upload
1. WHEN a signed-in user uploads a file THE SYSTEM SHALL accept .xlsm, .xls and .bas up to 20 MB via a presigned S3 URL that expires in 5 minutes.
2. IF the file is another type, too large, or has no VBA THEN THE SYSTEM SHALL say which, and how to export a macro-enabled copy from Excel.
3. .xlsb SHALL be rejected in R1 with guidance to save as .xlsm.

## R2 Extraction
1. WHEN a workbook is uploaded THE SYSTEM SHALL extract every VBA module (name, type, source, line count) with oletools.
2. THE SYSTEM SHALL extract sheet names, used ranges, named ranges, data-validation rules and sample cached values (max 50 rows per sheet) with openpyxl.
3. THE SYSTEM SHALL list procedures (Sub/Function, parameters with declared types, line span).

## R3 Coverage scan
1. THE SYSTEM SHALL classify each procedure as portable or flagged, with reasons: UserForm, event handler (Workbook_/Worksheet_), file I/O (Open/Kill/Dir/FileSystemObject), network/COM (CreateObject, Declare), Shell/SendKeys, ActiveX.
2. THE SYSTEM SHALL show the coverage report before any port starts and exclude flagged procedures from the contract.
