# Requirements: engine-core (packages/engine)
Introduction: the pure TypeScript heart of Testament. It models a macro's I/O contract, generates inputs, compares old and new outputs, and explains mismatches in terms of requirements. Covers scope items E4, E8 and the shared model for E3/E6/E9.

## R1 Contract model
User story: As the pipeline, I want one typed model of a macro's contract so every service agrees on inputs, outputs and requirements.
1. THE SYSTEM SHALL represent a contract as: entry procedure, typed inputs (number with min/max/decimals, integer with min/max, enum with values, string with pattern, boolean, date with range), typed outputs, and requirements (id, EARS text, citation Module:start-end).
2. THE SYSTEM SHALL validate contracts with a schema and reject unknown types with a message naming the field.
3. THE SYSTEM SHALL serialise contracts to JSON and parse them back losslessly (property: parse(serialise(c)) equals c).

## R2 Input generation
User story: As an analyst, I want realistic and edge-case inputs so the proof covers what my macro will really see.
1. WHEN given a contract and a seed THE SYSTEM SHALL generate N input tuples with fast-check, deterministically for the same seed.
2. THE SYSTEM SHALL include boundary values (min, max, 0, ±1 around declared thresholds found in requirements) in every batch.
3. IF an input range is empty or invalid THEN THE SYSTEM SHALL fail before generation with the input's name.

## R3 Equivalence oracle
User story: As an analyst, I want to know whether the new code matches the old macro, and where it doesn't.
1. WHEN given golden traces (inputs + old outputs) and a candidate function THE SYSTEM SHALL evaluate every trace and report matched/total.
2. THE SYSTEM SHALL compare numbers with an explicit tolerance per output (default exact to the declared decimals) and strings exactly.
3. THE SYSTEM SHALL return each mismatch with the input, old output, new output and absolute difference.
4. THE SYSTEM SHALL run 1,000 traces in under 1 second in Node and in the browser.

## R4 Mismatch → requirement tracing
1. WHEN a mismatch occurs THE SYSTEM SHALL rank the requirements most likely violated, using the requirement's citation lines, the input values near declared thresholds, and per-requirement properties.
2. THE SYSTEM SHALL name at least one requirement for every mismatch, or say "unexplained" explicitly.

## R5 VBA-faithful helpers
1. THE SYSTEM SHALL provide vbaRound (banker's rounding on decimals), vbaInt, vbaFix, vbaMod, vbaIntDiv and Variant coercion helpers used by generated ports.
2. Each helper SHALL have properties checked against recorded LibreOffice outputs (fixtures from the runner).

## R6 Proof report
1. THE SYSTEM SHALL produce a report: contract id, seed, N, input domain summary, match %, mismatches (capped at 50 with total count), coverage note listing flagged procedures, timestamp.
2. THE SYSTEM SHALL never state "equivalent" when N < 100 or any mismatch exists.
