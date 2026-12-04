# Implementation Plan: living-contract

- [x] 1. Export repo contents (port, form schema, traces, contract, spec, steering, hook, property tests, workflow, README, LICENSE)
  - _Requirements: 1.1_
- [x] 2. Zip download and push to a new GitHub repo (token never logged)
  - _Requirements: 1.2_
- [x] 3. testament-contract check: oracle + properties over stored traces
  - _Requirements: 2.1_
- [x] 4. Failure report and sticky PR comment naming requirement, input, old vs new
  - _Requirements: 2.2_
- [x] 5. Acceptance: removing the 15% cap fails and names the cap requirement
  - _Requirements: 2.3_
- [x] 6. Kiro hook in exported repos and in this repo (contract-check-on-save)
  - _Requirements: 3.1_
- [x] 7. Exported repos carry a vendored engine and checker; verified with npm install, npm test and npm run contract in a clean folder (removing the cap fails naming REQ-4)
  - _Requirements: 1.1_
