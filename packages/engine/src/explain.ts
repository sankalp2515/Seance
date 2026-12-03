import type { Contract, InputSpec, OutputSpec, Requirement } from "./contract.js";
import { thresholdsFor } from "./generate.js";
import type { Mismatch } from "./oracle.js";
import { citedLines, mentions, numbersIn, parseCitation, quotedIn } from "./text.js";
import type { Value } from "./values.js";

/** A per-requirement property: true when `output` is acceptable for `inputs` under that requirement. */
export type RequirementProperty = (inputs: Record<string, Value>, output: Value) => boolean;

export interface ExplainOptions {
  /** VBA source by module name, so cited lines can be read. */
  source?: Record<string, string>;
  properties?: Record<string, RequirementProperty>;
}

export interface Suspect {
  requirementId: string;
  score: number;
  reasons: string[];
}

export interface Explanation {
  mismatchIndex: number;
  /** Ranked, most likely first. Empty only when `unexplained` is true. */
  suspects: Suspect[];
  unexplained: boolean;
  /** The difference is exactly one unit in the output's last declared decimal place. */
  lastDigit: boolean;
}

const ROUNDING = /\bround(s|ed|ing)?\b|\bInt\(|\bFix\(|\bCLng\(|\bCInt\(|\bCCur\(/i;

function nearThreshold(spec: InputSpec, v: number, t: number): boolean {
  if (spec.type === "integer") return Math.abs(v - t) <= 1;
  const step = spec.type === "number" ? 10 ** -spec.decimals : 0;
  return Math.abs(v - t) <= Math.max(step, Math.abs(t) * 0.01);
}

function isLastDigit(out: OutputSpec | undefined, diff: number | null): boolean {
  if (!out || diff === null || out.decimals === undefined) return false;
  const unit = 10 ** -out.decimals;
  return Math.abs(diff - unit) < unit * 1e-6;
}

function scoreRequirement(
  contract: Contract,
  req: Requirement,
  m: Mismatch,
  lastDigit: boolean,
  opts: ExplainOptions,
): Suspect {
  const reasons: string[] = [];
  let score = 0;
  const cite = parseCitation(req.citation);
  const lines = opts.source?.[cite.module] !== undefined ? citedLines(opts.source[cite.module]!, req.citation) : "";
  const text = `${req.text}\n${lines}`;

  for (const spec of contract.inputs) {
    const v = m.inputs[spec.name];
    if (!mentions(text, spec.name)) continue;
    if (typeof v === "number") {
      const ts = [...thresholdsFor({ ...contract, requirements: [req] }, spec), ...(lines ? numbersIn(lines) : [])];
      const t = ts.find((t) => nearThreshold(spec, v, t));
      if (t !== undefined) {
        score += 3;
        reasons.push(`${spec.name}=${v} is at the threshold ${t} this requirement states`);
      }
    } else if (typeof v === "string" && quotedIn(text).includes(v)) {
      score += 2;
      reasons.push(`${spec.name}="${v}" is a case this requirement names`);
    }
  }

  if (mentions(text, m.output)) {
    score += 1;
    reasons.push(`it defines the output ${m.output}`);
  }

  if (lastDigit && ROUNDING.test(text)) {
    score += 4;
    reasons.push(
      lines && ROUNDING.test(lines)
        ? `the values differ by one unit in the last decimal place and ${req.citation} rounds`
        : "the values differ by one unit in the last decimal place and this requirement rounds",
    );
  }

  const prop = opts.properties?.[req.id];
  if (prop && typeof m.actual !== "object") {
    const okExpected = typeof m.expected === "object" && m.expected !== null ? true : prop(m.inputs, m.expected as Value);
    if (okExpected && !prop(m.inputs, m.actual as Value)) {
      score += 5;
      reasons.push(`the new output breaks this requirement's property`);
    }
  }

  // Tie-break: a narrower citation is a more specific suspect.
  const span = cite.end - cite.start + 1;
  return { requirementId: req.id, score: score > 0 ? score + 1 / (10 + span) : 0, reasons };
}

/** Rank the requirements most likely violated by one mismatch. Never silent: no suspect means "unexplained". */
export function explainMismatch(contract: Contract, m: Mismatch, opts: ExplainOptions = {}): Explanation {
  const out = contract.outputs.find((o) => o.name === m.output);
  const lastDigit = isLastDigit(out, m.absDiff);
  const suspects = contract.requirements
    .map((r) => scoreRequirement(contract, r, m, lastDigit, opts))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.requirementId.localeCompare(b.requirementId))
    .map((s) => ({ ...s, score: Math.round(s.score * 1000) / 1000 }));
  return { mismatchIndex: m.index, suspects, unexplained: suspects.length === 0, lastDigit };
}
