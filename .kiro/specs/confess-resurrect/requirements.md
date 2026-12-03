# Requirements: confess-resurrect (services/pipeline)
Covers E3 (I/O inference), E6 (Confession spec) and E7 (port + self-repair).

## R1 I/O contract inference
1. WHEN extraction completes THE SYSTEM SHALL propose a contract: entry procedure, inputs (from parameters, cells read, data validation, sample values) and outputs (return value, cells written).
2. THE SYSTEM SHALL show the proposal for the user to confirm or edit before tracing; nothing runs on an unconfirmed contract.

## R2 Confession (spec generation)
1. WHEN the contract is confirmed THE SYSTEM SHALL generate EARS requirements with the configured model (Gemini on Vertex AI by default, Claude on Amazon Bedrock as an option), each with id, text and a citation Module:start-end that exists in the source.
2. THE SYSTEM SHALL reject and regenerate any requirement whose citation is invalid.
3. Users SHALL be able to edit, add, delete and lock requirements.

## R3 Resurrection (port)
1. WHEN requirements are locked THE SYSTEM SHALL generate a TypeScript module implementing the entry procedure using engine VBA helpers, plus a typed form schema.
2. THE SYSTEM SHALL run the oracle; WHILE matched < total and round < 5 THE SYSTEM SHALL send mismatches and the relevant requirement to the model and regenerate.
3. THE SYSTEM SHALL record each repair round (match %, diff) for the timeline view.
4. IF 100% is not reached THEN THE SYSTEM SHALL present the best version with its mismatches, never hide them.

## R4 Cost control
1. THE SYSTEM SHALL cap tokens per project and stop with a clear message when reached.
