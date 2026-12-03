import type { Contract, OutputSpec } from "./contract.js";
import type { InputTuple } from "./generate.js";
import type { Value } from "./values.js";

/** One recorded run of the original macro. `error` is set when the macro raised instead of returning. */
export interface GoldenTrace {
  inputs: InputTuple;
  outputs?: Value[];
  error?: string;
}

/** A port under test. It returns one value (single output) or one value per declared output. */
export type Candidate = (...args: Value[]) => Value | Value[];

export interface Mismatch {
  index: number;
  inputs: Record<string, Value>;
  output: string;
  expected: Value | { error: string };
  actual: Value | { error: string };
  /** |expected - actual| for numeric outputs, else null. */
  absDiff: number | null;
}

export interface OracleResult {
  total: number;
  matched: number;
  mismatches: Mismatch[];
  elapsedMs: number;
}

/** The tolerance used for a numeric output: explicit, else "exact at the declared decimals", else exact. */
export function toleranceOf(out: OutputSpec): { tol: number; inclusive: boolean } {
  if (out.tolerance !== undefined) return { tol: out.tolerance, inclusive: true };
  if (out.decimals !== undefined) return { tol: 0.5 * 10 ** -out.decimals, inclusive: false };
  return { tol: 0, inclusive: true };
}

export function valuesMatch(out: OutputSpec, expected: Value, actual: Value): boolean {
  if (out.type === "number" || out.type === "integer") {
    if (typeof expected !== "number" || typeof actual !== "number") return expected === actual;
    if (Number.isNaN(expected) || Number.isNaN(actual)) return Number.isNaN(expected) && Number.isNaN(actual);
    if (out.type === "integer") return expected === actual;
    const d = Math.abs(expected - actual);
    const { tol, inclusive } = toleranceOf(out);
    return inclusive ? d <= tol : d < tol;
  }
  return expected === actual;
}

function named(contract: Contract, inputs: InputTuple): Record<string, Value> {
  return Object.fromEntries(contract.inputs.map((s, i) => [s.name, inputs[i] ?? null]));
}

/** Run every golden trace through the candidate and compare each declared output. */
export function checkEquivalence(contract: Contract, traces: GoldenTrace[], candidate: Candidate): OracleResult {
  const t0 = performance.now();
  const outs = contract.outputs;
  const mismatches: Mismatch[] = [];
  let matched = 0;

  traces.forEach((trace, index) => {
    if (trace.inputs.length !== contract.inputs.length) {
      throw new RangeError(`trace ${index} has ${trace.inputs.length} inputs, contract declares ${contract.inputs.length}`);
    }
    let actual: Value[] | null = null;
    let actualError: string | null = null;
    try {
      const r = candidate(...trace.inputs);
      actual = outs.length === 1 && !Array.isArray(r) ? [r] : (r as Value[]);
    } catch (e) {
      actualError = e instanceof Error ? e.message : String(e);
    }

    const before = mismatches.length;
    if (trace.error !== undefined || actualError !== null) {
      // Both raised: equivalent behaviour. One raised: a mismatch on the first output.
      if (!(trace.error !== undefined && actualError !== null)) {
        mismatches.push({
          index,
          inputs: named(contract, trace.inputs),
          output: outs[0]!.name,
          expected: trace.error !== undefined ? { error: trace.error } : (trace.outputs?.[0] ?? null),
          actual: actualError !== null ? { error: actualError } : (actual?.[0] ?? null),
          absDiff: null,
        });
      }
    } else {
      outs.forEach((o, k) => {
        const e = trace.outputs?.[k] ?? null;
        const a = actual?.[k] ?? null;
        if (!valuesMatch(o, e, a)) {
          mismatches.push({
            index,
            inputs: named(contract, trace.inputs),
            output: o.name,
            expected: e,
            actual: a,
            absDiff: typeof e === "number" && typeof a === "number" ? Math.abs(e - a) : null,
          });
        }
      });
    }
    if (mismatches.length === before) matched++;
  });

  return { total: traces.length, matched, mismatches, elapsedMs: performance.now() - t0 };
}
