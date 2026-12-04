/** Resurrection (R3): generate a port, prove it against golden traces, repair up to 5 rounds. */
import { checkEquivalence, explainMismatch, type Contract, type GoldenTrace, type OracleResult, type Requirement, type RequirementProperty } from "@testament/engine";
import { sourceMap, type Extraction } from "./extraction.js";
import { codeSlices } from "./confess.js";
import { extractFenced, type ModelClient } from "./model.js";
import { loadPort, PortLoadError } from "./port.js";
import { SYSTEM, portPrompt, repairPrompt, type MismatchForPrompt } from "./prompts.js";

export interface RepairRound {
  round: number;
  matched: number;
  total: number;
  matchPct: number;
  loadError?: string;
  /** Line diff from the previous round's code ("+ added", "- removed"). Empty for round 1. */
  diff: string[];
  code: string;
}

export interface ResurrectionResult {
  equivalent: boolean;
  best: RepairRound;
  bestResult: OracleResult | null;
  rounds: RepairRound[];
}

/** Minimal LCS line diff, enough for the timeline view. */
export function lineDiff(a: string, b: string): string[] {
  const x = a.split("\n");
  const y = b.split("\n");
  const n = x.length;
  const m = y.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = x[i] === y[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) {
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) out.push(`- ${x[i++]}`);
    else out.push(`+ ${y[j++]}`);
  }
  while (i < n) out.push(`- ${x[i++]}`);
  while (j < m) out.push(`+ ${y[j++]}`);
  return out;
}

export interface ResurrectOptions {
  maxRounds?: number;
  onRound?: (r: RepairRound) => void | Promise<void>;
  mismatchesPerRepair?: number;
  /** Validated per-requirement properties; they sharpen which requirement a mismatch breaks. */
  properties?: Record<string, RequirementProperty>;
}

export async function resurrect(
  ex: Extraction,
  contract: Contract,
  requirements: Requirement[],
  traces: GoldenTrace[],
  model: ModelClient,
  opts: ResurrectOptions = {},
): Promise<ResurrectionResult> {
  const maxRounds = Math.min(opts.maxRounds ?? 5, 5);
  const { slices } = codeSlices(ex, contract);
  const source = sourceMap(ex);
  const withReqs = { ...contract, requirements };
  const rounds: RepairRound[] = [];
  let best: { round: RepairRound; result: OracleResult | null } | null = null;
  let prompt = portPrompt(withReqs, requirements, slices);
  let previous = "";

  for (let round = 1; round <= maxRounds; round++) {
    const res = await model.complete({ system: SYSTEM, prompt });
    const code = extractFenced(res.text, "ts|typescript");
    let result: OracleResult | null = null;
    let loadError: string | undefined;
    try {
      const { candidate } = loadPort(code, withReqs);
      result = checkEquivalence(withReqs, traces, candidate);
    } catch (e) {
      if (!(e instanceof PortLoadError)) throw e;
      loadError = e.message;
    }
    const matched = result?.matched ?? 0;
    const total = result?.total ?? traces.length;
    const rec: RepairRound = {
      round,
      matched,
      total,
      matchPct: total ? Math.round((matched / total) * 10000) / 100 : 0,
      diff: round === 1 ? [] : lineDiff(previous, code),
      code,
      ...(loadError ? { loadError } : {}),
    };
    rounds.push(rec);
    await opts.onRound?.(rec);
    if (!best || matched > best.round.matched) best = { round: rec, result };
    if (result && matched === total) break;
    if (round === maxRounds) break;

    previous = code;
    const mismatches: MismatchForPrompt[] = (result?.mismatches ?? []).slice(0, opts.mismatchesPerRepair ?? 5).map((m) => {
      const ex2 = explainMismatch(withReqs, m, { source, ...(opts.properties ? { properties: opts.properties } : {}) });
      return {
        inputs: m.inputs,
        expected: m.expected,
        actual: m.actual,
        suspects: ex2.suspects.slice(0, 2).map((s) => ({ id: s.requirementId, text: requirements.find((r) => r.id === s.requirementId)?.text ?? "", reasons: s.reasons })),
      };
    });
    prompt = repairPrompt(withReqs, requirements, slices, code, loadError ? { loadError } : { matched, total, mismatches });
  }

  // R3.4: the best version is returned with its mismatches, never hidden.
  return { equivalent: !!best?.result && best.result.matched === best.result.total, best: best!.round, bestResult: best!.result, rounds };
}
