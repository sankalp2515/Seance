# Testament contract

This power is for a repository exported by Testament: a TypeScript port of an Excel VBA macro, the rules recovered from the macro as a Kiro spec, and the recorded runs of the original macro (`testament/traces.json`) that the port must reproduce exactly.

## Tools
- `list_requirements`: every recovered rule (REQ-n) with its citation into the VBA source and its EARS text.
- `show_requirement`: one rule by id (for example `REQ-4`): its EARS text, the cited original VBA lines, and the lines of the port tagged with that REQ id.
- `check_contract`: replays every recorded run against the current port. Returns pass, or fail with up to three failing runs per `testament.json`: the rule each one breaks, the inputs, the original's answer and the port's answer. A fail is returned as an error result.

If the repository has no `testament.json`, all three tools return an error saying there is no contract to check.

## Where to start
Before changing anything under `src/`, run `list_requirements`. After every change, run `check_contract`. The `change-a-proven-port` skill walks through a change end to end.

The MCP server runs from the workspace root and finds `testament.json` by searching the repository. It needs the exported repository's `npm install`, which puts `testament-mcp` in `node_modules/.bin` (the checker is vendored in `testament/vendor/`, nothing else is downloaded).

## What a pass means
A pass means the port matches every recorded run, not that it matches the original for inputs outside the recorded domain.
