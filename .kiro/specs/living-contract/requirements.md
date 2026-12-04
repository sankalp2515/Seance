# Requirements: living-contract
Covers E9 (GitHub Action + Kiro hook) and E11 (export). E10 (workbook re-check) is R2.

## R1 Export
1. WHEN a user exports THE SYSTEM SHALL produce a repo containing: the TS module, form app, golden traces, contract JSON, .kiro/specs/<macro>/requirements.md, property tests, the contract workflow, README and LICENSE.
2. THE SYSTEM SHALL offer zip download and push to a new GitHub repo the user owns.

## R2 testament-contract GitHub Action
1. WHEN a pull request changes the ported module THE SYSTEM SHALL run the oracle against the stored golden traces and the contract properties.
2. IF any trace mismatches THEN THE SYSTEM SHALL fail the check and comment with the violated requirement id, one failing input, old vs new output.
3. Acceptance: a planted PR that removes the 15% discount cap fails naming the cap requirement.

## R3 Kiro hook in exported repos
1. THE SYSTEM SHALL include a Kiro hook that re-runs the contract when the module is saved, so AI edits inside Kiro are caught before commit.
