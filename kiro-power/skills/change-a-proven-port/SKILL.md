---
name: change-a-proven-port
description: Change a ported VBA macro (refactor, speed up, extend) without changing any answer the original macro gives
---

# Change a proven port

## Step 1: Read the contract
Run `list_requirements`. For each rule the change touches, run `show_requirement` with its id (for example `REQ-4`) and read the original VBA lines and the tagged port lines.

## Step 2: Check the starting point
Run `check_contract`. It must pass before you change anything. If it fails, stop and report it: the repository is already out of contract.

## Step 3: Make the change
Edit the port under `src/`. Keep the `// REQ-n` tags on the lines that implement each rule. Use the engine helpers (`vbaRound`, `vbaCInt`, `vbaCLng`, `vbaInt`, `vbaMod`) for anything VBA does numerically.

## Step 4: Prove it
Run `check_contract` again.
- Pass: report the change and that all recorded runs still match. This covers the recorded inputs only.
- Fail: read which rule broke and the failing input (up to three are shown), fix the port, and run it again. Do not loosen a property, edit `testament/traces.json` or `testament/contract.json`, or delete tests to make it pass.

## Step 5: Run the tests
Run `npm test`. The same check runs in CI on every pull request.
