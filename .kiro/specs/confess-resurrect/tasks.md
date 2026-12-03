# Implementation Plan: confess-resurrect

- [x] 1. Contract inference with evidence per field; flagged procedures refused
  - _Requirements: 1.1_
- [x] 2. Confirm gate: nothing traces on an unconfirmed contract
  - _Requirements: 1.2_
- [x] 3. Confession: EARS requirements with citations; reject and regenerate invalid ones
  - _Requirements: 2.1, 2.2_
- [x] 4. Edit, add, delete, lock requirements
  - _Requirements: 2.3_
- [x] 5. Resurrection: sandboxed port loading and typed form schema
  - _Requirements: 3.1_
- [x] 6. Repair loop (≤5 rounds) with mismatches and suspected requirements; rounds recorded with diffs; best version kept
  - _Requirements: 3.2, 3.3, 3.4_
- [x] 7. Per-project token budget with a clear stop
  - _Requirements: 4.1_
- [x] 8. Provider switch: Gemini on Vertex AI (default, keyless WIF on Lambda) and Claude on Bedrock; refusals mapped to one error
  - _Requirements: 2.1, 3.1_
- [x] 9. Live provider check on the sample (11 requirements, 1,000/1,000 in round 1)
  - _Requirements: 2.1, 3.2_
