/**
 * Prompts. Per steering/security.md they carry code, contract shape and requirements only,
 * never workbook cell values.
 */
import type { Contract, Requirement } from "@testament/engine";

export const SYSTEM = `You are Testament, a careful legacy-code analyst. You read Excel VBA and describe exactly what it does, line by line, without improving or guessing. You know VBA's numeric semantics: Round is banker's rounding applied to the binary double, Int floors, Fix truncates, CLng/CInt round half to even and overflow with error 6, Mod and \\ round their operands to Long first, Select Case falls through to Case Else, string comparison is binary by default. Answer only in the format asked for.`;

export function numbered(source: string, from = 1, to?: number): string {
  const lines = source.split("\n");
  const end = to ?? lines.length;
  return lines
    .slice(from - 1, end)
    .map((l, i) => `${String(from + i).padStart(4, " ")}| ${l}`)
    .join("\n");
}

function shape(c: Contract): string {
  const ins = c.inputs
    .map((i) => {
      switch (i.type) {
        case "enum":
          return `- ${i.name}: one of ${i.values.map((v) => JSON.stringify(v)).join(", ")}`;
        case "number":
          return `- ${i.name}: number ${i.min}..${i.max}, ${i.decimals} decimals`;
        case "integer":
          return `- ${i.name}: integer ${i.min}..${i.max}`;
        case "date":
          return `- ${i.name}: date ${i.from}..${i.to} (ISO string)`;
        case "string":
          return `- ${i.name}: string matching /${i.pattern}/`;
        default:
          return `- ${i.name}: ${i.type}`;
      }
    })
    .join("\n");
  const outs = c.outputs.map((o) => `- ${o.name}: ${o.type}${o.decimals !== undefined ? `, ${o.decimals} decimals` : ""}`).join("\n");
  return `Entry: ${c.entry.module}.${c.entry.procedure} (${c.entry.kind})\nInputs:\n${ins}\nOutputs:\n${outs}`;
}

export interface SourceSlice {
  module: string;
  source: string;
  start: number;
  end: number;
}

function slices(s: SourceSlice[]): string {
  return s.map((x) => `Module ${x.module}, lines ${x.start}-${x.end}:\n${numbered(x.source, x.start, x.end)}`).join("\n\n");
}

export function confessPrompt(c: Contract, code: SourceSlice[]): string {
  return `Write the requirements this VBA code implements, as EARS statements.

${shape(c)}

Code (line numbers are part of the citation format, they are not in the file):
${slices(code)}

Rules:
1. One behaviour per requirement. Cover every branch, every constant and the final rounding or conversion.
2. Use EARS: "THE SYSTEM SHALL …", "WHEN <condition> THE SYSTEM SHALL …", "IF <condition> THEN THE SYSTEM SHALL …".
3. Name inputs and outputs exactly as above and quote literal values exactly as in the code (thresholds, strings, rates).
4. Cite the lines each requirement comes from as Module:start-end, using the line numbers shown. Cite the smallest range that holds the behaviour.
5. State VBA-specific semantics where they matter (banker's rounding, integer division, fall-through to Case Else).

Return only JSON:
\`\`\`json
{"requirements": [{"id": "REQ-1", "text": "…", "citation": "Module:12-12"}]}
\`\`\``;
}

export function fixCitationsPrompt(bad: { req: unknown; errors: string[] }[], code: SourceSlice[]): string {
  return `These requirements failed validation. Return corrected versions of only these, keeping their ids.

${bad.map((b) => `${JSON.stringify(b.req)}\n  problems: ${b.errors.join("; ")}`).join("\n")}

Code:
${slices(code)}

Return only JSON: \`\`\`json
{"requirements": [ … ]}
\`\`\``;
}

export const HELPERS = `vbaRound(x, decimals) — VBA Round (banker's rounding on the binary double)
vbaInt(x), vbaFix(x) — Int (floor) and Fix (truncate)
vbaCLng(v), vbaCInt(v) — CLng/CInt (half to even, overflow throws VbaError 6)
vbaMod(a, b), vbaIntDiv(a, b) — Mod and \\ (operands rounded to Long, error 11 on zero)
vbaCDbl(v), vbaCBool(v), vbaCStr(v), vbaCCur(v) — Variant conversions
checkLong(x) — throw VbaError 6 if x is outside Long
dateToSerial(iso), serialToDate(serial) — VBA date serials (day 0 = 1899-12-30)
VbaError(code, message) — throw this where VBA raises a runtime error`;

function signature(c: Contract): string {
  const ty = (t: string) => (t === "number" || t === "integer" ? "number" : t === "boolean" ? "boolean" : "string");
  const params = c.inputs.map((i) => `${i.name}: ${ty(i.type)}`).join(", ");
  const ret = c.outputs.length === 1 ? ty(c.outputs[0]!.type) : `[${c.outputs.map((o) => ty(o.type)).join(", ")}]`;
  return `export function ${c.entry.procedure}(${params}): ${ret}`;
}

export function portPrompt(c: Contract, reqs: Requirement[], code: SourceSlice[]): string {
  return `Port this VBA procedure to a TypeScript module that returns exactly the same values for every input.

${shape(c)}

Requirements (locked by the user):
${reqs.map((r) => `${r.id} [${r.citation}]: ${r.text}`).join("\n")}

VBA:
${slices(code)}

Write one module with:
  ${signature(c)}${c.entry.kind === "sub" ? "\n  (a Sub that reads input cells and writes output cells becomes a function from the input cells to the output cells)" : ""}
Rules:
- Import only from "@testament/engine". Available helpers:
${HELPERS}
- Never use Math.round, toFixed or Number rounding where VBA rounds; use the helpers.
- Keep VBA's order of floating-point operations so results match bit for bit.
- Raise VbaError where VBA would raise a runtime error.
- No I/O, no globals, no other imports. Comment each line with the REQ id it implements.

Return only the module in a \`\`\`ts block.`;
}

export interface MismatchForPrompt {
  inputs: Record<string, unknown>;
  expected: unknown;
  actual: unknown;
  suspects: { id: string; text: string; reasons: string[] }[];
}

export function repairPrompt(c: Contract, reqs: Requirement[], code: SourceSlice[], current: string, problem: { loadError?: string; matched?: number; total?: number; mismatches?: MismatchForPrompt[] }): string {
  const what = problem.loadError
    ? `The module failed to load: ${problem.loadError}`
    : `It matched the original macro on ${problem.matched} of ${problem.total} recorded inputs. Failing cases (expected = original VBA):\n${(problem.mismatches ?? [])
        .map(
          (m, i) =>
            `${i + 1}. inputs ${JSON.stringify(m.inputs)} expected ${JSON.stringify(m.expected)} got ${JSON.stringify(m.actual)}` +
            (m.suspects.length ? `\n   likely: ${m.suspects.map((s) => `${s.id} (${s.reasons.join(", ")}): ${s.text}`).join(" | ")}` : ""),
        )
        .join("\n")}`;
  return `Your TypeScript port of ${c.entry.module}.${c.entry.procedure} is not equivalent yet.

${what}

Current module:
\`\`\`ts
${current}
\`\`\`

Requirements:
${reqs.map((r) => `${r.id} [${r.citation}]: ${r.text}`).join("\n")}

VBA:
${slices(code)}

Fix the cause, not the symptom: do not special-case the failing inputs. Same rules as before (imports only from "@testament/engine", VBA helpers for rounding and conversion).
Return the whole corrected module in a \`\`\`ts block.`;
}
